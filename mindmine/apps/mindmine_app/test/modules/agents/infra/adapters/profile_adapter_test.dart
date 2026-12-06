import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/infra/adapters/profile_adapter.dart';

import '../../../../helpers/agent_fixtures.dart';

void main() {
  group('adaptDefaultPersona', () {
    test('reads the persona of the default profile', () {
      expect(adaptDefaultPersona(settingSpecsText), equals(defaultPersona));
    });

    test('gives an empty persona when the spec has none', () {
      expect(adaptDefaultPersona('{"profile": {"type": "object"}}'), isEmpty);
    });
  });

  group('buildChangedProfile', () {
    test('keeps the other keys of the saved profile', () {
      const savedSettings = AgentSettings(
        values: {
          'profile': {
            'name': 'andy',
            'model': {'api': 'lmstudio'},
            'persona': 'old',
          },
        },
        persona: 'old',
      );

      expect(
        buildChangedProfile(savedSettings, persona: 'new'),
        equals({
          'name': 'andy',
          'model': {'api': 'lmstudio'},
          'persona': 'new',
        }),
      );
    });
  });
}
