import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_settings_adapter.dart';

void main() {
  group('adaptAgentSettings', () {
    test('reads the persona of the profile', () {
      const settings = {
        'port': 55916,
        'profile': {'name': 'andy', 'persona': 'A cheerful companion.'},
      };

      expect(
        adaptAgentSettings({'settings': settings}),
        equals(
          const AgentSettings(
            values: settings,
            persona: 'A cheerful companion.',
          ),
        ),
      );
    });

    test('gives an empty persona to a profile with none', () {
      expect(
        adaptAgentSettings({
          'settings': {
            'profile': {'name': 'andy'},
          },
        }).persona,
        isEmpty,
      );
    });

    test('gives no settings for an error of the server', () {
      expect(
        adaptAgentSettings({'error': 'not found'}),
        equals(const AgentSettings(values: {}, persona: '')),
      );
    });
  });
}
