import { createServer } from 'node:http';
import {
  createBroadcastInputSchema,
  createHazardInputSchema,
  createIncidentInputSchema,
  createLookRequestInputSchema,
  EVENTS_PAGE_SIZE,
  joinIncidentInputSchema,
  nextLookRequestStatus,
  SOCKET_EVENTS,
  updateLookRequestInputSchema,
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
import { createSessions, hashToken, newToken } from './auth.js';
import { HttpError } from './errors.js';
import { lockActiveIncident, toWireEvent, writeEvent, type NewEvent } from './ledger.js';

export interface AppDeps {
  db: PrismaClient;
  redis: Redis;
  log: Logger;
  jwtSecret: string;
  cookieSecure: boolean;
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
    incident: {
      id: incident.id,
      title: incident.title,
      type: incident.type,
      status: incident.status,
      centerLat: incident.centerLat,
      centerLng: incident.centerLng,
      startedAt: incident.startedAt.toISOString(),
      closedAt: incident.closedAt?.toISOString() ?? null,
      ownerParticipantId: incident.ownerParticipantId,
    },
  };
}

export function createApp({ db, redis, log, jwtSecret, cookieSecure }: AppDeps) {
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

  /** Runs one change and its ledger row in one transaction, then broadcasts. */
  async function record<T>(
    incidentId: string,
    change: (tx: Prisma.TransactionClient) => Promise<{ result: T; event: NewEvent | null }>,
  ): Promise<T> {
    const { result, event } = await db.$transaction(async (tx) => {
      const seq = await lockActiveIncident(tx, incidentId);
      const outcome = await change(tx);
      if (outcome.event === null) {
        await tx.incident.update({ where: { id: incidentId }, data: { lastSeq: seq - 1 } });
        return { result: outcome.result, event: null };
      }
      return { result: outcome.result, event: await writeEvent(tx, incidentId, seq, outcome.event) };
    });
    if (event) publish(event);
    return result;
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
      const joinToken = newToken();
      const reviewToken = newToken();
      const actor = await db.$transaction(async (tx) => {
        const incident = await tx.incident.create({
          data: {
            title: input.title,
            type: input.type,
            centerLat: input.centerLat,
            centerLng: input.centerLng,
            joinTokenHash: hashToken(joinToken),
            reviewTokenHash: hashToken(reviewToken),
            lastSeq: 1,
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
          payload: { title: input.title },
        });
        return { participant, incident: owned };
      });
      res.setHeader('Set-Cookie', sessions.cookie({ sub: actor.participant.id, inc: actor.incident.id }));
      res.status(201).json({ session: toSession(actor), joinToken, reviewToken });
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
      const participant = await record(incident.id, async (tx) => {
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
      res.setHeader('Set-Cookie', sessions.cookie({ sub: participant.id, inc: incident.id }));
      res.status(201).json(toSession({ participant, incident }));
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
        where: { incidentId: incident.id, seq: { gt: after } },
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
      const id = await record(incident.id, async (tx) => {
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
          result: pin.id,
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
      res.status(201).json({ id });
    }),
  );

  app.post(
    '/api/look-requests',
    authed(async ({ participant, incident }, req, res) => {
      const input = createLookRequestInputSchema.parse(req.body);
      const id = await record(incident.id, async (tx) => {
        const created = await tx.droneRequest.create({
          data: { ...input, incidentId: incident.id, requestedById: participant.id, mode: 'LOOK_AT_POINT' },
        });
        return {
          result: created.id,
          event: {
            type: 'DRONE_LOOK_REQUESTED',
            actorId: participant.id,
            entityId: created.id,
            lat: input.lat,
            lng: input.lng,
            payload: { note: input.note, status: created.status },
          },
        };
      });
      res.status(201).json({ id });
    }),
  );

  app.patch(
    '/api/look-requests/:id',
    authed(async (actor, req, res) => {
      requireRole(actor, 'OWNER', 'OPERATOR');
      const { status } = updateLookRequestInputSchema.parse(req.body);
      const id = z.string().parse(req.params['id']);
      await record(actor.incident.id, async (tx) => {
        const current = await tx.droneRequest.findFirst({
          where: { id, incidentId: actor.incident.id },
        });
        if (!current) throw new HttpError(404, 'Request not found');
        if (nextLookRequestStatus(current.status) !== status) {
          throw new HttpError(409, `Cannot move from ${current.status} to ${status}`);
        }
        await tx.droneRequest.update({ where: { id }, data: { status } });
        return {
          result: id,
          event: {
            type: 'DRONE_LOOK_UPDATED',
            actorId: actor.participant.id,
            entityId: id,
            payload: { status },
          },
        };
      });
      res.json({ id });
    }),
  );

  app.post(
    '/api/broadcasts',
    authed(async ({ participant, incident }, req, res) => {
      const input = createBroadcastInputSchema.parse(req.body);
      const id = await record(incident.id, async (tx) => {
        const message = await tx.message.create({
          data: { ...input, incidentId: incident.id, senderId: participant.id, channel: 'BROADCAST' },
        });
        return {
          result: message.id,
          event: {
            type: 'MESSAGE_SENT',
            actorId: participant.id,
            entityId: message.id,
            payload: { body: input.body, requiresAck: input.requiresAck },
          },
        };
      });
      res.status(201).json({ id });
    }),
  );

  app.post(
    '/api/broadcasts/:id/ack',
    authed(async ({ participant, incident }, req, res) => {
      const id = z.string().parse(req.params['id']);
      await record(incident.id, async (tx) => {
        const message = await tx.message.findFirst({ where: { id, incidentId: incident.id } });
        if (!message) throw new HttpError(404, 'Broadcast not found');
        const key = { messageId_participantId: { messageId: id, participantId: participant.id } };
        const existing = await tx.messageAck.findUnique({ where: key });
        // A repeated ACK is a no-op, so a retry cannot write a second ledger row.
        if (existing?.status === 'ACKED') return { result: id, event: null };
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
    authed(async (actor, _req, res) => {
      requireRole(actor, 'OWNER');
      const { id } = actor.incident;
      await record(id, async (tx) => {
        await tx.incident.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date() } });
        return {
          result: id,
          event: { type: 'INCIDENT_CLOSED', actorId: actor.participant.id, entityId: id, payload: {} },
        };
      });
      await redis.set(revokedKey(id), '1');
      for (const socket of await io.in(room(id)).fetchSockets()) {
        if (socket.data.participantId !== actor.participant.id) socket.disconnect(true);
      }
      res.json({ id });
    }),
  );

  app.use(
    (err: unknown, _req: Request, res: Response, _next: express.NextFunction): void => {
      if (err instanceof HttpError) res.status(err.status).json({ error: err.message });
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

  io.on('connection', (socket) => {
    const { participantId, incidentId } = socket.data as { participantId: string; incidentId: string };
    void socket.join(room(incidentId));
    track(setPresence(incidentId, participantId, 'CONNECTED'));
    socket.on('disconnect', () => {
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
