CREATE TYPE "IncidentStatus" AS ENUM ('ACTIVE', 'CLOSED');

CREATE TYPE "ParticipantKind" AS ENUM ('OWNER', 'OPERATOR', 'FIELD', 'REMOTE');

CREATE TYPE "ParticipantStatus" AS ENUM ('JOINED', 'CONNECTED', 'DISCONNECTED', 'LEFT');

CREATE TYPE "AnnotationKind" AS ENUM ('PIN', 'POLYGON', 'SECTOR', 'STAGING');

CREATE TYPE "Severity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

CREATE TYPE "AnnotationStatus" AS ENUM ('ACTIVE', 'SUPERSEDED');

CREATE TYPE "MessageChannel" AS ENUM ('BROADCAST', 'GROUP', 'DIRECT');

CREATE TYPE "AckStatus" AS ENUM ('DELIVERED', 'ACKED');

CREATE TYPE "RequestMode" AS ENUM ('LOOK_AT_POINT', 'TRACK_PARTICIPANT');

CREATE TYPE "RequestStatus" AS ENUM ('PENDING', 'ACKNOWLEDGED', 'ON_TARGET', 'COMPLETED');

CREATE TABLE "Incident" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'ACTIVE',
    "joinTokenHash" TEXT NOT NULL,
    "reviewTokenHash" TEXT NOT NULL,
    "centerLat" DOUBLE PRECISION NOT NULL,
    "centerLng" DOUBLE PRECISION NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "ownerParticipantId" TEXT,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Participant" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "orgRole" TEXT NOT NULL,
    "kind" "ParticipantKind" NOT NULL,
    "status" "ParticipantStatus" NOT NULL DEFAULT 'JOINED',
    "lastLat" DOUBLE PRECISION,
    "lastLng" DOUBLE PRECISION,
    "lastMovedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    CONSTRAINT "Participant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "IncidentEvent" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actorId" TEXT,
    "entityId" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "IncidentEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MapAnnotation" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "kind" "AnnotationKind" NOT NULL,
    "label" TEXT NOT NULL,
    "severity" "Severity" NOT NULL,
    "geometry" JSONB NOT NULL,
    "status" "AnnotationStatus" NOT NULL DEFAULT 'ACTIVE',
    "supersededById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MapAnnotation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "targetRoleOrParticipantId" TEXT,
    "body" TEXT NOT NULL,
    "linkedAnnotationId" TEXT,
    "requiresAck" BOOLEAN NOT NULL,
    "senderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MessageAck" (
    "messageId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "status" "AckStatus" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MessageAck_pkey" PRIMARY KEY ("messageId", "participantId")
);

CREATE TABLE "DroneRequest" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "mode" "RequestMode" NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "targetParticipantId" TEXT,
    "note" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "assignedDroneId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DroneRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Incident_joinTokenHash_key" ON "Incident"("joinTokenHash");

CREATE UNIQUE INDEX "Incident_reviewTokenHash_key" ON "Incident"("reviewTokenHash");

CREATE INDEX "Participant_incidentId_idx" ON "Participant"("incidentId");

CREATE UNIQUE INDEX "IncidentEvent_incidentId_seq_key" ON "IncidentEvent"("incidentId", "seq");

CREATE INDEX "MapAnnotation_incidentId_idx" ON "MapAnnotation"("incidentId");

CREATE INDEX "Message_incidentId_idx" ON "Message"("incidentId");

CREATE INDEX "DroneRequest_incidentId_idx" ON "DroneRequest"("incidentId");

ALTER TABLE "Participant" ADD CONSTRAINT "Participant_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "IncidentEvent" ADD CONSTRAINT "IncidentEvent_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MapAnnotation" ADD CONSTRAINT "MapAnnotation_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Message" ADD CONSTRAINT "Message_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MessageAck" ADD CONSTRAINT "MessageAck_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DroneRequest" ADD CONSTRAINT "DroneRequest_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The ledger is append-only: reject edits and deletes at the database.
CREATE FUNCTION reject_ledger_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'IncidentEvent is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER incident_event_append_only
BEFORE UPDATE OR DELETE ON "IncidentEvent"
FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();
