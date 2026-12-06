import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/build_setting_inputs.dart';

const _specs = IListConst([
  SettingSpec(
    options: IListConst([]),
    key: 'load_memory',
    label: 'load_memory',
    type: .boolean,
    description: '',
    defaultValue: true,
  ),
  SettingSpec(
    options: IListConst([]),
    key: 'port',
    label: 'port',
    type: .number,
    description: '',
    defaultValue: 55916,
  ),
  SettingSpec(
    options: IListConst([]),
    key: 'host',
    label: 'host',
    type: .string,
    description: '',
    defaultValue: null,
  ),
  SettingSpec(
    options: IListConst([]),
    key: 'only_chat_with',
    label: 'only_chat_with',
    type: .array,
    description: '',
    defaultValue: <String>[],
  ),
]);

void main() {
  group('buildSettingInputs', () {
    test('takes the default value of a setting with no value', () {
      expect(
        buildSettingInputs(_specs, const {}),
        equals(
          const IMapConst<String, SettingInput>({
            'load_memory': .boolean(isEnabled: true),
            'port': .text('55916'),
            'host': .empty,
            'only_chat_with': .text('[]'),
          }),
        ),
      );
    });

    test('writes each value as the text of its field', () {
      expect(
        buildSettingInputs(_specs, const {
          'load_memory': false,
          'port': 25565,
          'host': 'example.org',
          'only_chat_with': ['bob'],
        }),
        equals(
          const IMapConst<String, SettingInput>({
            // ignore: use_named_constants, a disabled boolean is not an empty text
            'load_memory': .boolean(isEnabled: false),
            'port': .text('25565'),
            'host': .text('example.org'),
            'only_chat_with': .text('["bob"]'),
          }),
        ),
      );
    });
  });
}
