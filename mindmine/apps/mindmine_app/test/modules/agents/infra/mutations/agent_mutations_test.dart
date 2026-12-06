import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';

import '../../../../helpers/agent_fixtures.dart';
import '../../../../helpers/provider_container.dart';

const _andySettings = AgentSettings(
  values: andySettingsJson,
  persona: 'A cheerful companion.',
);

void main() {
  group('runAgentCommand', () {
    test('sends the event of the command with the agent name', () async {
      final server = buildFakeMindServerService();

      await runAgentCommand(
        buildContainerOf(server),
        command: .remove,
        agentName: 'andy',
      );

      expect(
        server.emittedEvents,
        equals([
          ['destroy-agent', 'andy'],
        ]),
      );
    });

    test('restarts an agent with the event that starts it', () async {
      final server = buildFakeMindServerService();

      await runAgentCommand(
        buildContainerOf(server),
        command: .restart,
        agentName: 'andy',
      );

      expect(
        server.emittedEvents,
        equals([
          ['start-agent', 'andy'],
        ]),
      );
    });

    test('sends nothing when the server is offline', () async {
      final server = buildFakeMindServerService(isConnected: false);

      await runAgentCommand(
        buildContainerOf(server),
        command: .remove,
        agentName: 'andy',
      );

      expect(server.emittedEvents, isEmpty);
    });
  });

  group('runAgentOrder', () {
    test('sends the order as a message of the administrator', () async {
      final server = buildFakeMindServerService();

      await runAgentOrder(
        buildContainerOf(server),
        order: .stopTasks,
        agentName: 'andy',
      );

      expect(
        server.emittedEvents,
        equals([
          [
            'send-message',
            'andy',
            {'from': 'ADMIN', 'message': '!stop'},
          ],
        ]),
      );
    });

    test('stops the tasks before it tells the agent to stay', () async {
      final server = buildFakeMindServerService();

      await runAgentOrder(
        buildContainerOf(server),
        order: .stayStill,
        agentName: 'andy',
      );

      expect(
        server.emittedEvents,
        equals([
          [
            'send-message',
            'andy',
            {'from': 'ADMIN', 'message': '!stop'},
          ],
          [
            'send-message',
            'andy',
            {'from': 'ADMIN', 'message': '!stance stay'},
          ],
        ]),
      );
    });
  });

  group('runApplyAgentSettings', () {
    test('sends the settings with the saved profile and the persona', () async {
      final server = buildFakeMindServerService();

      await runApplyAgentSettings(
        buildContainerOf(server),
        agentName: 'andy',
        savedSettings: _andySettings,
        settings: const {'port': 25565},
        persona: ' A quiet companion. ',
      );

      expect(
        server.emittedEvents,
        equals([
          [
            'set-agent-settings',
            'andy',
            {
              'port': 25565,
              'profile': {'name': 'andy', 'persona': 'A quiet companion.'},
            },
          ],
        ]),
      );
    });

    test('drops an empty persona for the default one', () async {
      final server = buildFakeMindServerService();

      await runApplyAgentSettings(
        buildContainerOf(server),
        agentName: 'andy',
        savedSettings: _andySettings,
        settings: const {},
        persona: '  ',
      );

      expect(
        server.emittedEvents,
        equals([
          [
            'set-agent-settings',
            'andy',
            {
              'profile': {'name': 'andy'},
            },
          ],
        ]),
      );
    });
  });
}
