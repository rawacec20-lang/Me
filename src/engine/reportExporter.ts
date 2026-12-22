import { ARCHITECTURE_LAYERS, TECHNICAL_AUDIT_INVENTORY } from './auditInventory';
import type { ExperimentDatabaseState } from './experimentDb';
import type { PlatformCapabilitySummary, SensorDescriptor } from './sensorTypes';
import type { SpatialWorldState, TelemetryEvent } from './types';

export interface ResearchReportInput {
  roomId: string;
  world: SpatialWorldState;
  capabilities: PlatformCapabilitySummary;
  sensors: SensorDescriptor[];
  experiments: ExperimentDatabaseState;
  events: TelemetryEvent[];
}

export function buildScientificReportJson(input: ResearchReportInput): string {
  return JSON.stringify(
    {
      schema: 'omniscan-ar-research-report/v2',
      generatedAt: new Date().toISOString(),
      roomId: input.roomId,
      platformCapabilities: input.capabilities,
      sensorRegistry: input.sensors,
      spatialSummary: {
        wallCount: input.world.walls.length,
        locationCount: input.world.locations.length,
        definedItemCount: input.world.definedItems.length,
        lidarPointsCount: input.world.realPointCloud.length,
        coloredMeshPointsCount: input.world.coloredMeshPoints.length,
        anomaliesCount: input.world.anomalies.length,
        activeEmittersCount: input.world.emitters.length,
      },
      experimentsSummary: {
        savedSpatialScans: input.experiments.spatialScans.length,
        savedOpticalCaptures: input.experiments.opticalCaptures.length,
        savedRfSnapshots: input.experiments.rfSnapshots.length,
      },
      emitters: input.world.emitters,
      anomalies: input.world.anomalies,
      recentEvents: input.events.slice(0, 40),
      auditInventory: TECHNICAL_AUDIT_INVENTORY,
      architectureLayers: ARCHITECTURE_LAYERS,
    },
    null,
    2
  );
}

export function buildRfAndSensorsCsv(input: Pick<ResearchReportInput, 'sensors' | 'world'>): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines: string[] = [
    'SECTION,ID,NAME,TYPE_OR_KIND,PLATFORM_OR_SOURCE,STATE_OR_FREQ,VALUE_OR_RSSI,UNIT_OR_CONFIDENCE,CALIBRATION_OR_NOTES',
  ];
  for (const s of input.sensors) {
    lines.push(
      [
        'SENSOR',
        s.id,
        s.name,
        s.type,
        s.platform,
        s.connectionState,
        s.lastValueSummary ?? 'N/D',
        s.unit,
        `${s.calibrationState} | ${s.acquisitionMethod}`,
      ]
        .map(esc)
        .join(',')
    );
  }
  for (const e of input.world.emitters) {
    lines.push(
      [
        'RF_EMITTER',
        e.id,
        e.name,
        e.kind,
        e.sourceDetail || 'Desconocido',
        e.frequencyLabel,
        e.rawRssiMeasured ? `${e.rssiDbm} dBm` : `${e.emfMicroTesla.toFixed(1)} uT / IR ${e.irIntensity}%`,
        `${e.confidence}% conf`,
        e.rawRssiMeasured ? 'RSSI medido' : 'Estimado / Sin RSSI crudo',
      ]
        .map(esc)
        .join(',')
    );
  }
  return lines.join('\n');
}

export function buildMarkdownAuditAndExperimentReport(input: ResearchReportInput): string {
  const connectedCount = input.sensors.filter((s) => s.connectionState === 'connected').length;
  const lines: string[] = [
    `# OMNISCAN AR (EchoMesh 3D) — Informe Técnico de Investigación`,
    `- **Fecha**: ${new Date().toISOString()}`,
    `- **Sala Mesh**: ${input.roomId}`,
    `- **Plataforma activa**: ${input.capabilities.platform.toUpperCase()} (${input.capabilities.runtimeKind})`,
    `- **Sensores conectados**: ${connectedCount} / ${input.sensors.length}`,
    '',
    `## 1. Registro de Sensores Activos`,
    `| Sensor | Tipo | Plataforma | Estado | Método de adquisición | Limitaciones |`,
    `|---|---|---|---|---|---|`,
    ...input.sensors.map(
      (s) =>
        `| ${s.name} | ${s.type} | ${s.platform} | ${s.connectionState} | ${s.acquisitionMethod} | ${s.limitations.replace(/\|/g, '/')} |`
    ),
    '',
    `## 2. Estado Espacial 3D`,
    `- Muros registrados: ${input.world.walls.length}`,
    `- Puntos RGB/Foto/LiDAR: ${input.world.coloredMeshPoints.length}`,
    `- Puntos LiDAR/Sonar: ${input.world.realPointCloud.length}`,
    `- Escaneos guardados en BD: ${input.experiments.spatialScans.length}`,
    `- Anormalidades detectadas: ${input.world.anomalies.length}`,
    '',
    `## 3. Matriz de Auditoría Técnica (Fase 1)`,
    `| Módulo | Capa | Estado Real | Entradas Reales | Limitaciones |`,
    `|---|---|---|---|---|`,
    ...TECHNICAL_AUDIT_INVENTORY.map(
      (m) =>
        `| ${m.moduleName} | ${m.layer} | ${m.status} | ${m.realInputs.replace(/\|/g, '/')} | ${m.limitationsAndFindings.replace(/\|/g, '/')} |`
    ),
    '',
  ];
  return lines.join('\n');
}

export function triggerTextFileDownload(
  content: string,
  fileName: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
