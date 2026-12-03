import {
  deviceSettingValue,
  deviceSettingsCatalog,
  deviceSettingsPatch,
  readDeviceSetting,
  settableDeviceSettings,
} from '../device-settings-catalog';
import type { DeviceSettingsResource } from '../../types';

const transport = 'abstractions.network.sip_transport';

const view: DeviceSettingsResource = {
  object: 'device_settings',
  settings: { abstractions: { network: { sip_transport: 'tcp' } } },
  defaults: { abstractions: { network: { sip_transport: 'tls' } } },
  sources: { [transport]: 'platform' },
  settable: [transport, 'abstractions.features.not_in_this_catalog'],
};

describe('deviceSettingsCatalog', () => {
  it('describes the SIP transport', () => {
    expect(deviceSettingsCatalog.find((d) => d.path === transport)).toEqual({
      path: transport,
      kind: 'enum',
      options: ['udp', 'tcp', 'tls'],
      labelKey: 'sipTransport',
      confirmOn: ['tls'],
    });
  });

  it('offers exactly the user languages and formats the API accepts', () => {
    const options = (path: string) => deviceSettingsCatalog.find((d) => d.path === path)?.options;
    expect(options('abstractions.regional.language')).toEqual(['en-US', 'fr-CA', 'es-MX']);
    expect(options('abstractions.display.time_format')).toEqual(['12h', '24h']);
    expect(options('abstractions.display.date_format')).toEqual(['M/D/Y', 'D/M/Y', 'Y-M-D']);
  });

  it('renders the phone directory as a boolean', () => {
    expect(
      deviceSettingsCatalog.find((d) => d.path === 'abstractions.features.directory_enabled')
    ).toEqual({
      path: 'abstractions.features.directory_enabled',
      kind: 'boolean',
      labelKey: 'directory',
      confirmOn: ['true'],
    });
  });

  it('has unique paths', () => {
    const paths = deviceSettingsCatalog.map((d) => d.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe('settableDeviceSettings', () => {
  it('keeps what the API allows and the catalog describes, in catalog order', () => {
    expect(settableDeviceSettings(view).map((d) => d.path)).toEqual([transport]);
  });

  it('hides a catalog entry the level cannot write', () => {
    expect(settableDeviceSettings({ ...view, settable: [] })).toEqual([]);
  });
});

describe('readDeviceSetting', () => {
  it('reads a dotted path, undefined when unset', () => {
    expect(readDeviceSetting(view.settings, transport)).toBe('tcp');
    expect(readDeviceSetting(view.defaults, transport)).toBe('tls');
    expect(readDeviceSetting({}, transport)).toBeUndefined();
  });
});

describe('deviceSettingsPatch', () => {
  it('nests a value under its path', () => {
    expect(deviceSettingsPatch(transport, 'udp')).toEqual({
      settings: { abstractions: { network: { sip_transport: 'udp' } } },
    });
  });

  it('sends null to clear back to inherit', () => {
    expect(deviceSettingsPatch(transport, null)).toEqual({
      settings: { abstractions: { network: { sip_transport: null } } },
    });
  });
});

describe('deviceSettingValue', () => {
  const byPath = (path: string) => deviceSettingsCatalog.find((d) => d.path === path)!;

  it('saves an integer option as a number, zero included', () => {
    expect(deviceSettingValue(byPath('abstractions.audio.ring_volume_min'), '0')).toBe(0);
    expect(deviceSettingValue(byPath('abstractions.features.ringtone'), '4')).toBe(4);
  });

  it('keeps an enum option as its string', () => {
    expect(deviceSettingValue(byPath('abstractions.audio.voice_boost'), 'high')).toBe('high');
  });
});
