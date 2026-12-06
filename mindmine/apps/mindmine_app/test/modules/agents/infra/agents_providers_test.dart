import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';

import '../../../helpers/agent_fixtures.dart';
import '../../../helpers/provider_container.dart';

void main() {
  group('agentsProvider', () {
    test('forgets the agents when the connection stops', () async {
      final server = buildFakeMindServerService();
      final container = buildContainerOf(server)
        ..listen(agentsProvider, (_, _) {});
      server.receive('agents-status', agentsStatusJson);
      await pumpEventQueue();
      expect(container.read(agentsProvider).value, hasLength(3));

      server.changeConnection(isConnected: false);
      await pumpEventQueue();

      expect(container.read(agentsProvider).value, isEmpty);
    });
  });

  group('agentStatesProvider', () {
    test('asks the server for the states at each connection', () async {
      final server = buildFakeMindServerService(isConnected: false);
      final container = buildContainerOf(server)
        ..listen(agentStatesProvider, (_, _) {});
      await pumpEventQueue();
      expect(server.emittedEvents, isEmpty);

      server.changeConnection(isConnected: true);
      await pumpEventQueue();
      server.receive('state-update', agentStatesJson);
      await pumpEventQueue();

      expect(
        server.emittedEvents,
        equals([
          ['listen-to-agents'],
        ]),
      );
      expect(container.read(agentStateProvider('andy'))?.health, equals(18));

      server.changeConnection(isConnected: false);
      await pumpEventQueue();

      expect(container.read(agentStateProvider('andy')), isNull);
    });
  });

  group('lastMessagesProvider', () {
    test('keeps the last message of each agent', () async {
      final server = buildFakeMindServerService();
      final container = buildContainerOf(server)
        ..listen(lastMessagesProvider, (_, _) {});

      server
        ..receive('bot-output', ['andy', 'Hello'])
        ..receive('bot-output', ['bob', 'Hi'])
        ..receive('bot-output', ['andy', 'On my way!']);
      await pumpEventQueue();

      expect(
        container.read(lastMessagesProvider),
        equals(const IMapConst({'andy': 'On my way!', 'bob': 'Hi'})),
      );
    });
  });

  group('agentSettingsProvider', () {
    test('fails when the server is offline', () async {
      final container = buildContainerOf(
        buildFakeMindServerService(isConnected: false),
      );

      await expectLater(
        container.read(agentSettingsProvider('andy').future),
        throwsStateError,
      );
    });

    test('reads the settings that the server gives', () async {
      final container = buildContainerOf(buildFakeMindServerService());

      expect(
        await container.read(agentSettingsProvider('andy').future),
        equals(
          const AgentSettings(
            values: andySettingsJson,
            persona: 'A cheerful companion.',
          ),
        ),
      );
    });
  });
}
