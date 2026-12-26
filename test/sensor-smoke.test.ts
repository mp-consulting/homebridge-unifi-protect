/* Copyright(C) 2026, Mickael Palma / MP Consulting. All rights reserved.
 *
 * sensor-smoke.test.ts: Tests for the smoke and carbon monoxide detection policy (protect-sensor-smoke.ts).
 *
 * Covers which sensors are smoke detector hardware, which alarms a detector detects, when an alarm is sounding, and which faults stand against which HomeKit
 * service.
 */
import { SMOKE_ALARM_TYPES, carbonMonoxideDetected, carbonMonoxideFaultReasons, smokeAlarmCapable, smokeDetected, smokeDetectorAlarmTypes,
  smokeDetectorHardware, smokeFaultReasons } from '../src/devices/protect-sensor-smoke.js';
import { describe, expect, it } from 'vitest';
import type { ProtectSensorSmokeStatus } from '../src/unifi/index.js';

// The status block a healthy smoke detector reports at rest. Tests name only the members they move.
function makeSmokeStatus(overrides: Partial<ProtectSensorSmokeStatus> = {}): ProtectSensorSmokeStatus {

  return { alarmSilenced: false, batteryLow: false, batteryVoltage: 0, cleanSmokeSensor: false, coAlarm: false, coSensorFault: false, coValue: 0, enabled: true,
    endOfLife: false, ready: true, smokeAlarm: false, smokeSensorFault: false, smokeValue: 0, testing: false, troubleHushed: false, wasMounted: true,
    ...overrides };
}

describe('Smoke detector hardware', () => {

  it.each([

    { config: { marketName: 'USL Smoke', type: 'USL-Smoke-US' }, expected: true, label: 'the detector as the controller reports it' },
    { config: { marketName: 'Some Other Name', type: 'USL-Smoke-EU' }, expected: true, label: "another region's type under the family prefix" },
    { config: { marketName: 'USL Smoke' }, expected: true, label: 'the market name alone' },
    { config: { marketName: 'UP Sense', type: 'UFP-SENSE' }, expected: false, label: 'a UP Sense, which only listens for alarm sounds' },
    { config: { marketName: 'USL Glass Break', type: 'USL-GlassBreak-US' }, expected: false, label: 'another SuperLink sensor' },
    { config: { type: 'USL-SmokeExtra-US' }, expected: false, label: 'a type sharing the stem without the family hyphen' },
    { config: {}, expected: false, label: 'a record with neither field' },
  ])('$label is detector hardware: $expected', ({ config, expected }) => {

    expect(smokeDetectorHardware(config)).toBe(expected);
  });
});

describe('Advertised alarm types', () => {

  it('reports nothing for a sensor that advertises no alarm types', () => {

    expect(smokeAlarmCapable(undefined, SMOKE_ALARM_TYPES.smoke)).toBe(false);
    expect(smokeAlarmCapable([], SMOKE_ALARM_TYPES.carbonMonoxide)).toBe(false);
  });

  it('reports only the alarm types that are advertised', () => {

    expect(smokeAlarmCapable(['smoke'], SMOKE_ALARM_TYPES.smoke)).toBe(true);
    expect(smokeAlarmCapable(['smoke'], SMOKE_ALARM_TYPES.carbonMonoxide)).toBe(false);
    expect(smokeAlarmCapable([ 'smoke', 'CO' ], SMOKE_ALARM_TYPES.carbonMonoxide)).toBe(true);
    expect(smokeAlarmCapable(['glassBreak'], SMOKE_ALARM_TYPES.smoke)).toBe(false);
  });
});

describe('The alarms a smoke detector detects', () => {

  it('follows the advertised alarm types when they name at least one of ours', () => {

    expect(smokeDetectorAlarmTypes([ 'smoke', 'CO' ])).toEqual([ 'CO', 'smoke' ]);
    expect(smokeDetectorAlarmTypes(['smoke'])).toEqual(['smoke']);
    expect(smokeDetectorAlarmTypes([ 'glassBreak', 'CO' ])).toEqual(['CO']);
  });

  // A smoke detector must never be left with no alarm sensor because of what a controller did not say, so the model decides when the alarm types can't.
  it.each([

    { alarmTypes: undefined, label: 'no alarm types at all' },
    { alarmTypes: [], label: 'an empty list of alarm types' },
    { alarmTypes: ['glassBreak'], label: 'only alarm types we do not know' },
  ])('detects both smoke and carbon monoxide when the controller advertises $label', ({ alarmTypes }) => {

    expect(smokeDetectorAlarmTypes(alarmTypes)).toEqual([ 'CO', 'smoke' ]);
  });
});

describe('Alarm detection', () => {

  // The controller can send a status block that carries only some of its members. An alarm it says nothing about is neither sounding nor clear.
  it('has no reading for an alarm the status block says nothing about, without disturbing the other', () => {

    const smokeOnly = { smokeAlarm: true } as unknown as ProtectSensorSmokeStatus;
    const carbonMonoxideOnly = { coAlarm: false } as unknown as ProtectSensorSmokeStatus;

    expect(smokeDetected(smokeOnly)).toBe(true);
    expect(carbonMonoxideDetected(smokeOnly)).toBeUndefined();
    expect(carbonMonoxideDetected(carbonMonoxideOnly)).toBe(false);
    expect(smokeDetected(carbonMonoxideOnly)).toBeUndefined();
  });

  it.each([ null, 1, 'true', {}])('has no reading for an alarm flag of %j, which is not a boolean', (value) => {

    const status = makeSmokeStatus({ coAlarm: value, smokeAlarm: value } as never);

    expect(smokeDetected(status)).toBeUndefined();
    expect(carbonMonoxideDetected(status)).toBeUndefined();
  });

  it('reports no alarm for a detector at rest', () => {

    expect(smokeDetected(makeSmokeStatus())).toBe(false);
    expect(carbonMonoxideDetected(makeSmokeStatus())).toBe(false);
  });

  it('keeps the smoke and carbon monoxide alarms apart', () => {

    expect(smokeDetected(makeSmokeStatus({ smokeAlarm: true }))).toBe(true);
    expect(carbonMonoxideDetected(makeSmokeStatus({ smokeAlarm: true }))).toBe(false);
    expect(carbonMonoxideDetected(makeSmokeStatus({ coAlarm: true }))).toBe(true);
    expect(smokeDetected(makeSmokeStatus({ coAlarm: true }))).toBe(false);
  });

  it('does not treat a self-test, with its raised raw readings, as an alarm', () => {

    const selfTest = makeSmokeStatus({ coValue: 1, smokeValue: 3410, testing: true });

    expect(smokeDetected(selfTest)).toBe(false);
    expect(carbonMonoxideDetected(selfTest)).toBe(false);
  });
});

describe('Fault flags', () => {

  it.each([

    { carbonMonoxide: [], flags: {}, label: 'a healthy detector', smoke: [] },
    { carbonMonoxide: [], flags: { cleanSmokeSensor: true }, label: 'a smoke chamber that needs cleaning', smoke: ['cleanSmokeSensor'] },
    { carbonMonoxide: [], flags: { smokeSensorFault: true }, label: 'a smoke sensor fault', smoke: ['smokeSensorFault'] },
    { carbonMonoxide: ['coSensorFault'], flags: { coSensorFault: true }, label: 'a carbon monoxide sensor fault', smoke: [] },
    { carbonMonoxide: ['endOfLife'], flags: { endOfLife: true }, label: 'a detector at end of life', smoke: ['endOfLife'] },
    { carbonMonoxide: ['disabled'], flags: { enabled: false }, label: 'a detector that is disabled', smoke: ['disabled'] },
    { carbonMonoxide: ['notReady'], flags: { ready: false }, label: 'a detector that is not ready', smoke: ['notReady'] },
    { carbonMonoxide: [ 'coSensorFault', 'disabled', 'notReady', 'endOfLife' ],
      flags: { cleanSmokeSensor: true, coSensorFault: true, enabled: false, endOfLife: true, ready: false, smokeSensorFault: true },
      label: 'every fault at once', smoke: [ 'smokeSensorFault', 'disabled', 'notReady', 'endOfLife', 'cleanSmokeSensor' ] },
    { carbonMonoxide: [], flags: { alarmSilenced: true, batteryLow: true, troubleHushed: true }, label: 'conditions that are not sensor faults', smoke: [] },
  ])('$label faults the smoke sensor with $smoke and the carbon monoxide sensor with $carbonMonoxide', ({ carbonMonoxide, flags, smoke }) => {

    const status = makeSmokeStatus(flags);

    expect(smokeFaultReasons(status)).toEqual(smoke);
    expect(carbonMonoxideFaultReasons(status)).toEqual(carbonMonoxide);
  });

  it('reports no fault for flags a status block leaves out or does not send as booleans', () => {

    const partial = { cleanSmokeSensor: 1, coSensorFault: 'true', enabled: null, smokeAlarm: true } as unknown as ProtectSensorSmokeStatus;

    expect(smokeFaultReasons(partial)).toEqual([]);
    expect(carbonMonoxideFaultReasons(partial)).toEqual([]);
  });
});
