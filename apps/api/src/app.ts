import { createServer } from 'node:http';
import {
  closeIncidentInputSchema,
  createBroadcastInputSchema,
  createHazardInputSchema,
  createIncidentInputSchema,
  createLookRequestInputSchema,
  EVENTS_PAGE_SIZE,
  joinIncidentInputSchema,
  nextLookRequestStatus,
  SOCKET_EVENTS,
  updateLookRequestInputSchema,
  type CreateIncidentResult,
  type IncidentEvent,
  type Session,
} from '@lir/shared';
import type { Incident, Participant, Prisma, PrismaClient } from '@prisma/client';
import express, { type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Server } from 'socket.io';
import { z } from 'zod';
import type { BugId } from './bugs.js';
import { createSessions, hashToken, newToken } from './auth.js';
import { HttpError, versionConflictError } from './errors.js';
import {
  executeIdempotent,
  readIdempotencyKey,
  type IdempotencyStore,
} from './idempotency.js';
import { lockActiveIncident, toWireEvent, writeEvent, type NewEvent } from './ledger.js';
import { toWireDroneRequest, toWireIncident } from './occ.js';
import { checkReadiness } from './probes.js';

export interface AppDeps {
  db: PrismaClient;
  redis: Redis;
  log: Logger;
  jwtSecret: string;
  cookieSecure: boolean;
  readyzTimeoutMs?: number;
  /** Deliberate defects. Empty in normal use. */
  bugs?: ReadonlySet<BugId>;
}

interface Actor {
  participant: Participant;
  incident: Incident;
}

const room = (incidentId: string) => `incident:${incidentId}`;
const revokedKey = (incidentId: string) => `incident:${incidentId}:revoked`;

function toSession({ participant, incident }: Actor): Session {
  return {
    participantId: participant.id,
    kind: participant.kind,
    incident: toWireIncident(incident),
  };
}

export function createApp({ db, redis, log, jwtSecret, cookieSecure, readyzTimeoutMs, bugs = new Set() }: AppDeps) {
  const sessions = createSessions(jwtSecret, cookieSecure);
  const app = express();
  const server = createServer(app);
  const io = new Server(server, { serveClient: false });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '16kb' }));

  const limit = (max: number) =>
    rateLimit({ windowMs: 60_000, limit: max, standardHeaders: 'draft-7', legacyHeaders: false });
  const entryLimit = limit(30);

  const publish = (event: IncidentEvent) =>
    io.to(room(event.incidentId)).emit(SOCKET_EVENTS.incidentEvent, event);

  const idempotencyStore: IdempotencyStore<Prisma.TransactionClient> = {
    find: (scope, key) =>
      db.idempotencyKey.findUnique({ where: { scope_key: { scope, key } } }),
    save: async (tx, record) => {
      await tx.idempotencyKey.create({
        data: {
          scope: record.scope,
          key: record.key,
          requestHash: record.requestHash,
          statusCode: record.statusCode,
          responseBody: record.responseBody as Prisma.InputJsonValue,
        },
      });
    },
    transaction: (fn) => db.$transaction(fn),
  };

  /** Runs one change and its ledger row inside an existing transaction. */
  async function recordInTx<T>(
    tx: Prisma.TransactionClient,
    incidentId: string,
    change: (tx: Prisma.TransactionClient) => Promise<{ result: T; event: NewEvent | null }>,
  ): Promise<{ result: T; event: IncidentEvent | null }> {
    const seq = await lockActiveIncident(tx, incidentId);
    const outcome = await change(tx);
    if (outcome.event === null) {
      await tx.incident.update({ where: { id: incidentId }, data: { lastSeq: seq - 1 } });
      return { result: outcome.result, event: null };
    }
    return { result: outcome.result, event: await writeEvent(tx, incidentId, seq, outcome.event) };
  }

  /** Runs one change and its ledger row in one transaction, then broadcasts. */
  async function record<T>(
    incidentId: string,
    change: (tx: Prisma.TransactionClient) => Promise<{ result: T; event: NewEvent | null }>,
  ): Promise<T> {
    const { result, event } = await db.$transaction((tx) => recordInTx(tx, incidentId, change));
    if (event) publish(event);
    return result;
  }

  /** Runs a creation mutation with optional transactional Idempotency-Key support. */
  function createIdempotent<T>(
    req: Request,
    res: Response,
    scope: string,
    incidentId: string,
    change: (tx: Prisma.TransactionClient) => Promise<{ result: T; event: NewEvent | null }>,
  ): Promise<void> {
    const key = readIdempotencyKey(req.headers['idempotency-key']);
    return executeIdempotent(idempotencyStore, {
      scope: `${scope}:${incidentId}`,
      key,
      rawBody: req.body,
      work: async (tx) => {
        const { result, event } = await recordInTx(tx, incidentId, change);
        return {
          statusCode: 201,
          body: result,
          ...(event ? { afterCommit: () => publish(event) } : {}),
        };
      },
    }).then((outcome) => {
      res.status(outcome.statusCode).json(outcome.body);
    });
  }

  async function findActor(cookieHeader: string | undefined): Promise<Actor> {
    const claims = sessions.read(cookieHeader);
    if (!claims) throw new HttpError(401, 'No valid session');
    const found = await db.participant.findFirst({
      where: { id: claims.sub, incidentId: claims.inc },
      include: { incident: true },
    });
    if (!found) throw new HttpError(401, 'No valid session');
    const { incident, ...participant } = found;
    return { participant, incident };
  }

  /** After close, only the owner keeps read access. */
  async function assertAccess({ participant, incident }: Actor): Promise<void> {
    if (participant.kind === 'OWNER') return;
    if (incident.status === 'CLOSED' || (await redis.exists(revokedKey(incident.id)))) {
      throw new HttpError(403, 'Incident is closed');
    }
  }

  const route =
    (handler: (req: Request, res: Response) => Promise<void>): express.RequestHandler =>
    (req, res, next) => {
      handler(req, res).catch(next);
    };

  const authed = (handler: (actor: Actor, req: Request, res: Response) => Promise<void>) =>
    route(async (req, res) => {
      const actor = await findActor(req.headers.cookie);
      await assertAccess(actor);
      await handler(actor, req, res);
    });

  function requireRole(actor: Actor, ...kinds: Participant['kind'][]): void {
    if (!kinds.includes(actor.participant.kind)) throw new HttpError(403, 'Role not allowed');
  }

  const healthzHandler = (_req: Request, res: Response) => {
    res.json({ status: 'ok', uptimeSec: Math.round(process.uptime()) });
  };
  app.get('/api/healthz', healthzHandler);
  app.get('/healthz', healthzHandler);

  const readyzHandler = route(async (_req, res) => {
    const result = await checkReadiness(
      {
        postgres: () => db.$queryRaw`SELECT 1`,
        redis: () => redis.ping(),
      },
      readyzTimeoutMs,
    );
    if (!result.ready) {
      log.warn({ checks: result.checks }, 'readiness check failed');
      res.status(503).json({ status: result.status, checks: result.checks });
      return;
    }
    res.json({ status: result.status, checks: result.checks });
  });
  app.get('/api/readyz', readyzHandler);
  app.get('/readyz', readyzHandler);

  app.get(
    '/api/health',
    route(async (_req, res) => {
      try {
        await Promise.all([db.$queryRaw`SELECT 1`, redis.ping()]);
        res.json({ status: 'ok' });
      } catch (err) {
        log.error({ err }, 'health check failed');
        res.status(503).json({ status: 'degraded' });
      }
    }),
  );

  app.use('/api', limit(900));

  app.post(
    '/api/incidents',
    entryLimit,
    route(async (req, res) => {
      const input = createIncidentInputSchema.parse(req.body);
      const key = readIdempotencyKey(req.headers['idempotency-key']);
      const outcome = await executeIdempotent<Prisma.TransactionClient, CreateIncidentResult>(
        idempotencyStore,
        {
          scope: 'POST:/api/incidents',
          key,
          rawBody: req.body,
          work: async (tx) => {
            const joinToken = newToken();
            const reviewToken = newToken();
            const incident = await tx.incident.create({
              data: {
                title: input.title,
                type: input.type,
                centerLat: input.centerLat,
                centerLng: input.centerLng,
                joinTokenHash: hashToken(joinToken),
                reviewTokenHash: hashToken(reviewToken),
                lastSeq: 1,
                version: 1,
              },
            });
            const participant = await tx.participant.create({
              data: {
                incidentId: incident.id,
                displayName: input.ownerName,
                orgRole: input.ownerOrgRole,
                kind: 'OWNER',
              },
            });
            const owned = await tx.incident.update({
              where: { id: incident.id },
              data: { ownerParticipantId: participant.id },
            });
            await writeEvent(tx, incident.id, 1, {
              type: 'INCIDENT_STARTED',
              actorId: participant.id,
              entityId: incident.id,
              lat: input.centerLat,
              lng: input.centerLng,
              payload: { title: input.title, version: owned.version },
            });
            return {
              statusCode: 201,
              body: { session: toSession({ participant, incident: owned }), joinToken, reviewToken },
            };
          },
        },
      );
      const { session } = outcome.body;
      res.setHeader('Set-Cookie', sessions.cookie({ sub: session.participantId, inc: session.incident.id }));
      res.status(outcome.statusCode).json(outcome.body);
    }),
  );

  app.post(
    '/api/join',
    entryLimit,
    route(async (req, res) => {
      const input = joinIncidentInputSchema.parse(req.body);
      const incident = await db.incident.findUnique({
        where: { joinTokenHash: hashToken(input.joinToken) },
      });
      if (!incident) throw new HttpError(404, 'Invite link is not valid');
      const key = bugs.has('duplicate-join')
        ? null
        : readIdempotencyKey(req.headers['idempotency-key']);
      const outcome = await executeIdempotent<Prisma.TransactionClient, Session>(idempotencyStore, {
        scope: `POST:/api/join:${incident.id}`,
        key,
        rawBody: req.body,
        work: async (tx) => {
          const { result, event } = await recordInTx(tx, incident.id, async () => {
            const created = await tx.participant.create({
              data: {
                incidentId: incident.id,
                displayName: input.displayName,
                orgRole: input.orgRole,
                kind: input.kind,
              },
            });
            return {
              result: created,
              event: {
                type: 'PARTICIPANT_JOINED',
                actorId: created.id,
                entityId: created.id,
                payload: { displayName: created.displayName, orgRole: created.orgRole },
              },
            };
          });
          return {
            statusCode: 201,
            body: toSession({ participant: result, incident }),
            ...(event ? { afterCommit: () => publish(event) } : {}),
          };
        },
      });
      const session = outcome.body;
      res.setHeader('Set-Cookie', sessions.cookie({ sub: session.participantId, inc: incident.id }));
      res.status(outcome.statusCode).json(session);
    }),
  );

  app.get(
    '/api/session',
    authed(async (actor, _req, res) => {
      res.json(toSession(actor));
    }),
  );

  app.get(
    '/api/events',
    authed(async ({ incident }, req, res) => {
      const after = z.coerce.number().int().nonnegative().default(0).parse(req.query['after']);
      const rows = await db.incidentEvent.findMany({
        where: {
          incidentId: incident.id,
          seq: { gt: bugs.has('replay-skips-event') && after > 0 ? after + 1 : after },
        },
        orderBy: { seq: 'asc' },
        take: EVENTS_PAGE_SIZE,
      });
      res.json({ events: rows.map(toWireEvent) });
    }),
  );

  app.post(
    '/api/hazards',
    authed(async ({ participant, incident }, req, res) => {
      const input = createHazardInputSchema.parse(req.body);
      await createIdempotent(req, res, 'POST:/api/hazards', incident.id, async (tx) => {
        const pin = await tx.mapAnnotation.create({
          data: {
            incidentId: incident.id,
            kind: 'PIN',
            label: input.label,
            severity: input.severity,
            geometry: { type: 'Point', coordinates: [input.lng, input.lat] },
            createdById: participant.id,
          },
        });
        return {
          result: { id: pin.id },
          event: {
            type: 'PIN_CREATED',
            actorId: participant.id,
            entityId: pin.id,
            lat: input.lat,
            lng: input.lng,
            payload: { label: input.label, severity: input.severity },
          },
        };
      });
    }),
  );

  app.post(
    '/api/look-requests',
    authed(async ({ participant, incident }, req, res) => {
      const input = createLookRequestInputSchema.parse(req.body);
      await createIdempotent(req, res, 'POST:/api/look-requests', incident.id, async (tx) => {
        const created = await tx.droneRequest.create({
          data: {
            ...input,
            incidentId: incident.id,
            requestedById: participant.id,
            mode: 'LOOK_AT_POINT',
            version: 1,
          },
        });
        return {
          result: { id: created.id, version: created.version },
          event: {
            type: 'DRONE_LOOK_REQUESTED',
            actorId: participant.id,
            entityId: created.id,
            lat: input.lat,
            lng: input.lng,
            payload: { note: input.note, status: created.status, version: created.version },
          },
        };
      });
    }),
  );

  app.patch(
    '/api/look-requests/:id',
    authed(async (actor, req, res) => {
      requireRole(actor, 'OWNER', 'OPERATOR');
      const input = updateLookRequestInputSchema.parse(req.body);
      const { status } = input;
      const expectedVersion = bugs.has('stale-write') ? undefined : input.expectedVersion;
      const id = z.string().parse(req.params['id']);
      const updated = await record(actor.incident.id, async (tx) => {
        const current = await tx.droneRequest.findFirst({
          where: { id, incidentId: actor.incident.id },
        });
        if (!current) throw new HttpError(404, 'Request not found');
        const targetVersion = expectedVersion ?? current.version;
        if (current.version !== targetVersion) {
          throw versionConflictError(current.version, toWireDroneRequest(current));
        }
        if (nextLookRequestStatus(current.status) !== status) {
          throw new HttpError(409, `Cannot move from ${current.status} to ${status}`);
        }
        const { count } = await tx.droneRequest.updateMany({
          where: { id, incidentId: actor.incident.id, version: targetVersion },
          data: { status, version: { increment: 1 } },
        });
        if (count === 0) {
          const latest = await tx.droneRequest.findFirstOrThrow({
            where: { id, incidentId: actor.incident.id },
          });
          throw versionConflictError(latest.version, toWireDroneRequest(latest));
        }
        const nextVersion = targetVersion + 1;
        return {
          result: { id, version: nextVersion },
          event: {
            type: 'DRONE_LOOK_UPDATED',
            actorId: actor.participant.id,
            entityId: id,
            payload: { status, version: nextVersion },
          },
        };
      });
      res.json(updated);
    }),
  );

  app.post(
    '/api/broadcasts',
    authed(async ({ participant, incident }, req, res) => {
      const input = createBroadcastInputSchema.parse(req.body);
      await createIdempotent(req, res, 'POST:/api/broadcasts', incident.id, async (tx) => {
        const message = await tx.message.create({
          data: { ...input, incidentId: incident.id, senderId: participant.id, channel: 'BROADCAST' },
        });
        return {
          result: { id: message.id },
          event: {
            type: 'MESSAGE_SENT',
            actorId: participant.id,
            entityId: message.id,
            payload: { body: input.body, requiresAck: input.requiresAck },
          },
        };
      });
    }),
  );

  app.post(
    '/api/broadcasts/:id/ack',
    authed(async ({ participant, incident }, req, res) => {
      const id = z.string().parse(req.params['id']);
      await record(incident.id, async (tx) => {
        const message = await tx.message.findFirst({
          where: bugs.has('cross-incident-ack') ? { id } : { id, incidentId: incident.id },
        });
        if (!message) throw new HttpError(404, 'Broadcast not found');
        const key = { messageId_participantId: { messageId: id, participantId: participant.id } };
        const existing = await tx.messageAck.findUnique({ where: key });
        // A repeated ACK is a no-op, so a retry cannot write a second ledger row.
        if (existing?.status === 'ACKED' && !bugs.has('double-ack')) return { result: id, event: null };
        await tx.messageAck.upsert({
          where: key,
          create: { messageId: id, participantId: participant.id, status: 'ACKED' },
          update: { status: 'ACKED' },
        });
        return {
          result: id,
          event: {
            type: 'BROADCAST_ACKED',
            actorId: participant.id,
            entityId: id,
            payload: { participantName: participant.displayName },
          },
        };
      });
      res.json({ id });
    }),
  );

  app.post(
    '/api/incident/close',
    authed(async (actor, req, res) => {
      requireRole(actor, 'OWNER');
      const { expectedVersion } = closeIncidentInputSchema.parse(req.body ?? {});
      const { id } = actor.incident;
      const result = await db.$transaction(async (tx) => {
        const existing = await tx.incident.findUniqueOrThrow({ where: { id } });
        const targetVersion = expectedVersion ?? existing.version;
        if (expectedVersion !== undefined && existing.version !== targetVersion) {
          throw versionConflictError(existing.version, toWireIncident(existing));
        }
        const seq = await lockActiveIncident(tx, id);
        const { count } = await tx.incident.updateMany({
          where: { id, status: 'ACTIVE', version: targetVersion },
          data: { status: 'CLOSED', closedAt: new Date(), version: { increment: 1 } },
        });
        if (count === 0) {
          const latest = await tx.incident.findUniqueOrThrow({ where: { id } });
          throw versionConflictError(latest.version, toWireIncident(latest));
        }
        const nextVersion = targetVersion + 1;
        const event = await writeEvent(tx, id, seq, {
          type: 'INCIDENT_CLOSED',
          actorId: actor.participant.id,
          entityId: id,
          payload: { version: nextVersion },
        });
        return { result: { id, version: nextVersion }, event };
      });
      publish(result.event);
      await redis.set(revokedKey(id), '1');
      const sockets = bugs.has('close-keeps-sockets') ? [] : await io.in(room(id)).fetchSockets();
      for (const socket of sockets) {
        if (socket.data.participantId !== actor.participant.id) socket.disconnect(true);
      }
      res.json(result.result);
    }),
  );

  app.use(
    (err: unknown, _req: Request, res: Response, _next: express.NextFunction): void => {
      if (err instanceof HttpError) res.status(err.status).json(err.body ?? { error: err.message });
      else if (err instanceof z.ZodError) res.status(400).json({ error: 'Invalid request' });
      else if (err instanceof SyntaxError) res.status(400).json({ error: 'Invalid JSON' });
      else {
        log.error({ err }, 'request failed');
        res.status(500).json({ error: 'Internal error' });
      }
    },
  );

  io.use((socket, next) => {
    findActor(socket.handshake.headers.cookie)
      .then(async (actor) => {
        await assertAccess(actor);
        socket.data = { participantId: actor.participant.id, incidentId: actor.incident.id };
        next();
      })
      .catch((err: unknown) => {
        if (!(err instanceof HttpError)) log.error({ err }, 'socket auth failed');
        next(new Error('unauthorized'));
      });
  });

  async function setPresence(
    incidentId: string,
    participantId: string,
    status: 'CONNECTED' | 'DISCONNECTED',
  ): Promise<void> {
    try {
      await record(incidentId, async (tx) => {
        await tx.participant.update({
          where: { id: participantId },
          data: { status, lastSeenAt: new Date() },
        });
        return {
          result: null,
          event:
            status === 'DISCONNECTED'
              ? { type: 'PARTICIPANT_DISCONNECTED', actorId: participantId, entityId: participantId, payload: {} }
              : null,
        };
      });
    } catch (err) {
      // A closed incident is immutable, so presence is not recorded.
      if (!(err instanceof HttpError)) log.error({ err }, 'presence update failed');
    }
  }

  const pending = new Set<Promise<void>>();
  const track = (work: Promise<void>) => {
    pending.add(work);
    void work.finally(() => pending.delete(work));
  };

  async function broadcastPresenceCount(incidentId: string): Promise<void> {
    try {
      const sockets = await io.in(room(incidentId)).fetchSockets();
      io.to(room(incidentId)).emit(SOCKET_EVENTS.presenceCount, sockets.length);
    } catch (err) {
      log.error({ err }, 'presence count broadcast failed');
    }
  }

  io.on('connection', (socket) => {
    const { participantId, incidentId } = socket.data as { participantId: string; incidentId: string };
    track(
      Promise.resolve(socket.join(room(incidentId))).then(() =>
        broadcastPresenceCount(incidentId),
      ),
    );
    track(setPresence(incidentId, participantId, 'CONNECTED'));
    socket.on(
      SOCKET_EVENTS.pingRtt,
      (
        clientTs: unknown,
        ack?: (payload: { clientTs: unknown; serverTs: number }) => void,
      ) => {
        if (typeof ack === 'function') ack({ clientTs, serverTs: Date.now() });
      },
    );
    socket.on('disconnect', () => {
      track(broadcastPresenceCount(incidentId));
      const stillOnline = [...io.of('/').sockets.values()].some(
        (other) => other.data.participantId === participantId,
      );
      if (!stillOnline) track(setPresence(incidentId, participantId, 'DISCONNECTED'));
    });
  });

  async function close(): Promise<void> {
    await new Promise<void>((resolve) => {
      void io.close(() => resolve());
    });
    await Promise.all(pending);
  }

  return { server, close };
}
