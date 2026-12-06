import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/filter_setting_specs.dart';

const _host = SettingSpec(
  key: 'host',
  label: 'Server address',
  type: .string,
  description: 'The server host',
  defaultValue: '127.0.0.1',
  options: IListConst([]),
);
const _loadMemory = SettingSpec(
  key: 'load_memory',
  label: 'load_memory',
  type: .boolean,
  description: 'Load the memory',
  defaultValue: false,
  options: IListConst([]),
);
const _specs = IListConst([_host, _loadMemory]);

void main() {
  group('filterSettingSpecs', () {
    test('keeps all the settings for an empty query', () {
      expect(filterSettingSpecs(_specs, '  '), equals(_specs));
    });

    test('finds a setting by its key, in any case', () {
      expect(filterSettingSpecs(_specs, 'LOAD_'), equals([_loadMemory]));
    });

    test('finds a setting by its label', () {
      expect(filterSettingSpecs(_specs, 'address'), equals([_host]));
    });

    test('finds a setting by its description', () {
      expect(filterSettingSpecs(_specs, 'server'), equals([_host]));
    });

    test('keeps only the settings that contain each word', () {
      expect(filterSettingSpecs(_specs, 'the memory'), equals([_loadMemory]));
      expect(filterSettingSpecs(_specs, 'host memory'), isEmpty);
    });
  });
}
