import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';

import '../../../../helpers/agent_fixtures.dart';

void main() {
  group('adaptSettingSpecs', () {
    test('reads the settings but the profile, the key when no label', () {
      expect(
        adaptSettingSpecs(settingSpecsText),
        equals(
          const IListConst([
            SettingSpec(
              options: IListConst([]),
              key: 'host',
              label: 'Server address',
              type: .string,
              description: 'The server host',
              defaultValue: '127.0.0.1',
            ),
            SettingSpec(
              options: IListConst([]),
              key: 'port',
              label: 'port',
              type: .number,
              description: 'The server port',
              defaultValue: 55916,
            ),
            SettingSpec(
              options: IListConst([]),
              key: 'load_memory',
              label: 'load_memory',
              type: .boolean,
              description: 'Load the memory',
              defaultValue: false,
            ),
            SettingSpec(
              options: IListConst([]),
              key: 'only_chat_with',
              label: 'only_chat_with',
              type: .array,
              description: 'Agents to chat with',
              defaultValue: <Object?>[],
            ),
          ]),
        ),
      );
    });

    test('gives no setting for a text that is not a JSON object', () {
      expect(adaptSettingSpecs('[]'), isEmpty);
    });
  });
}
