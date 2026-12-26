/* Copyright(C) 2017-2026, HJD (https://github.com/hjdhjd). All rights reserved.
 * Copyright(C) 2026, Mickael Palma / MP Consulting. All rights reserved.
 *
 * protect-sensor-smoke.ts: Smoke and carbon monoxide detection policy for UniFi Protect sensors.
 */
import type { ProtectSensorSmokeStatus } from '../unifi/index.js';

// Every decision we make about a smoke detector lives here: whether a sensor is detector hardware at all, which alarms it detects, whether an alarm is
// sounding, and which of the detector's faults stand against which HomeKit service. These are pure functions, so the service gates, the characteristic
// handlers, the logging, and MQTT all agree on what "detected" and "faulted" mean.

// The alarm types a UniFi Protect sensor advertises in featureFlags.alarmTypes, as they appear on the wire.
export const SMOKE_ALARM_TYPES = { carbonMonoxide: 'CO', smoke: 'smoke' } as const;

// One of the alarm types a smoke detector can report.
export type SmokeAlarmType = (typeof SMOKE_ALARM_TYPES)[keyof typeof SMOKE_ALARM_TYPES];

// A reason we report one of the sensors of a smoke detector as faulted.
export type SmokeFaultReason = 'cleanSmokeSensor' | 'coSensorFault' | 'disabled' | 'endOfLife' | 'notReady' | 'smokeSensorFault';

// How we recognize each fault in a status block. We only believe a flag that is really there: a member the controller left out of the block is not a fault.
// A detector that says it is disabled or not ready is not watching for anything, so we report both as faults. Upstream does not: see PORTING.md.
const FAULT_TESTS: Readonly<Record<SmokeFaultReason, (status: ProtectSensorSmokeStatus) => boolean>> = {

  cleanSmokeSensor: status => status.cleanSmokeSensor === true,
  coSensorFault: status => status.coSensorFault === true,
  disabled: status => status.enabled === false,
  endOfLife: status => status.endOfLife === true,
  notReady: status => status.ready === false,
  smokeSensorFault: status => status.smokeSensorFault === true,
};

// Which faults stand against which service, in the order we report them. Both sensors share the faults of the detector as a whole: being disabled, not being
// ready, and reaching the end of its life. Beyond that, each answers for its own sensor fault, and the smoke sensor also answers for a smoke chamber that
// needs cleaning.
const CARBON_MONOXIDE_FAULTS: readonly SmokeFaultReason[] = [ 'coSensorFault', 'disabled', 'notReady', 'endOfLife' ];
const SMOKE_FAULTS: readonly SmokeFaultReason[] = [ 'smokeSensorFault', 'disabled', 'notReady', 'endOfLife', 'cleanSmokeSensor' ];

// Decide whether a sensor is smoke detector hardware, based on its model. Nothing else on the wire can tell us: a UP Sense listens for the sound of smoke and
// carbon monoxide alarms, so it advertises the same alarm types a detector does and reports a status block alongside them. We match the model type by its
// family prefix so that every regional variant is recognized.
export function smokeDetectorHardware(config: { readonly marketName?: string; readonly type?: string }): boolean {

  return (config.marketName === 'USL Smoke') || (config.type?.startsWith('USL-Smoke-') ?? false);
}

// Decide which alarms a sensor detects. A sensor that isn't smoke detector hardware detects none, whatever it advertises. For a detector, the alarm types the
// controller advertises decide, as long as they name at least one of ours. When they don't - the controller leaves them out, sends an empty list, or lists
// only types we don't know - the model decides instead, and the model is a smoke and carbon monoxide detector. A detector must never end up with no alarm
// sensor at all because of what a controller did not say.
export function smokeDetectorAlarmTypes(config: { readonly featureFlags?: { readonly alarmTypes?: readonly string[] }; readonly marketName?: string;
  readonly type?: string; }): SmokeAlarmType[] {

  if(!smokeDetectorHardware(config)) {

    return [];
  }

  const all = Object.values(SMOKE_ALARM_TYPES);
  const advertised = all.filter(alarmType => config.featureFlags?.alarmTypes?.includes(alarmType));

  return advertised.length ? advertised : all;
}

// Read an alarm flag from a status block. We answer undefined, meaning we have no reading, unless the flag is really a boolean: the controller can send a
// status block that carries only some of its members, and an alarm it said nothing about is neither sounding nor clear.
function alarmReading(value: unknown): boolean | undefined {

  return (typeof value === 'boolean') ? value : undefined;
}

// Whether the detector is reporting a carbon monoxide alarm, or undefined when the status block doesn't say.
//
// OPEN QUESTION: we have yet to capture what a detector sends during a real alarm, as opposed to a self-test. We read the coAlarm and smokeAlarm flags alone
// and do not consult the coAlarmTriggeredAt and smokeAlarmTriggeredAt timestamps, because we don't know how they behave: whether they are set before, with, or
// instead of the flags, or when they clear. The sensor logs the raw status block and both timestamps at debug level whenever they change so that a capture of a
// real alarm can settle this. Should the timestamps turn out to matter, this function and smokeDetected() are where to teach it: both would need the timestamps
// passed in, since they live on the sensor rather than in the status block.
export function carbonMonoxideDetected(status: ProtectSensorSmokeStatus): boolean | undefined {

  return alarmReading(status.coAlarm);
}

// Whether the detector is reporting a smoke alarm, or undefined when the status block doesn't say. The open question above applies here too.
export function smokeDetected(status: ProtectSensorSmokeStatus): boolean | undefined {

  return alarmReading(status.smokeAlarm);
}

// Return the faults that stand against the carbon monoxide sensor. The list is empty when nothing is wrong.
export function carbonMonoxideFaultReasons(status: ProtectSensorSmokeStatus): SmokeFaultReason[] {

  return CARBON_MONOXIDE_FAULTS.filter(reason => FAULT_TESTS[reason](status));
}

// Return the faults that stand against the smoke sensor. The list is empty when nothing is wrong.
export function smokeFaultReasons(status: ProtectSensorSmokeStatus): SmokeFaultReason[] {

  return SMOKE_FAULTS.filter(reason => FAULT_TESTS[reason](status));
}
