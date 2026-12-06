import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/domain/usecases/parse_setting_inputs.dart';

const _specs = IListConst([
  SettingSpec(
    options: IListConst([]),
    key: 'load_memory',
    label: 'load_memory',
    type: .boolean,
    description: '',
    defaultValue: null,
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
    defaultValue: null,
  ),
]);

void main() {
  group('parseSettingInputs', () {
    test('gives each input the type of its setting', () {
      expect(
        parseSettingInputs(
          _specs,
          const IMapConst<String, SettingInput>({
            'load_memory': .boolean(isEnabled: true),
            'port': .text('25565'),
            'host': .text('example.org'),
            'only_chat_with': .text('["bob"]'),
          }),
        ),
        equals({
          'load_memory': true,
          'port': 25565,
          'host': 'example.org',
          'only_chat_with': ['bob'],
        }),
      );
    });

    test('reads a missing input as an empty value', () {
      expect(
        parseSettingInputs(_specs, const IMapConst({})),
        equals({
          'load_memory': false,
          'port': 55916,
          'host': '',
          'only_chat_with': null,
        }),
      );
    });

    test('gives the default number for a text that is not a number', () {
      final settings = parseSettingInputs(
        _specs,
        const IMapConst<String, SettingInput>({'port': .text('1.2.3')}),
      );

      expect(settings['port'], equals(55916));
    });

    test('keeps a text that is not JSON as it is', () {
      final settings = parseSettingInputs(
        _specs,
        const IMapConst<String, SettingInput>({'only_chat_with': .text('bob')}),
      );

      expect(settings['only_chat_with'], equals('bob'));
    });
  });
}
