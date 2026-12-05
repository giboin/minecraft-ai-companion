import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_creation.dart';
import 'package:mindmine/modules/agents/domain/models/game_world.dart';
import 'package:mindmine/modules/agents/domain/models/profile_pick.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/provider_container.dart';

const _profile = PickedProfile(name: 'andy', json: {'name': 'andy'});

void main() {
  group('runServerCommand', () {
    test('sends the event of the command', () async {
      final server = FakeMindServerService();

      await runServerCommand(buildContainerOf(server), .shutdown);

      expect(
        server.emittedEvents,
        equals([
          ['shutdown'],
        ]),
      );
    });
  });

  group('runCreateAgent', () {
    test('sends the settings with the profile', () async {
      final server = FakeMindServerService(
        responses: const IMapConst({
          'create-agent': {'success': true},
        }),
      );

      final creation = await runCreateAgent(
        buildContainerOf(server),
        settings: const {'port': 25565},
        profile: _profile,
      );

      expect(creation, equals(const AgentCreation.created()));
      expect(
        server.emittedEvents,
        equals([
          [
            'create-agent',
            {
              'port': 25565,
              'profile': {'name': 'andy'},
            },
          ],
        ]),
      );
    });

    test('gives the reason of a refusal of the server', () async {
      final server = FakeMindServerService(
        responses: const IMapConst({
          'create-agent': {'success': false, 'error': 'Agent already exists'},
        }),
      );

      final creation = await runCreateAgent(
        buildContainerOf(server),
        settings: const {},
        profile: _profile,
      );

      expect(
        creation,
        equals(
          const AgentCreation.refused(refusalReason: 'Agent already exists'),
        ),
      );
    });
  });

  group('runJoinWorld', () {
    test('sends the address of the world', () async {
      final server = FakeMindServerService(
        responses: const IMapConst({
          'join-world': {'success': true},
        }),
      );

      final creation = await runJoinWorld(
        buildContainerOf(server),
        const GameWorld(
          host: '127.0.0.1',
          port: 55916,
          name: 'New World',
          version: '1.21.8',
        ),
      );

      expect(creation, equals(const AgentCreation.created()));
      expect(
        server.emittedEvents,
        equals([
          [
            'join-world',
            {'host': '127.0.0.1', 'port': 55916},
          ],
        ]),
      );
    });
  });

  group('runCreateAgent with no profile', () {
    test('sends the settings only', () async {
      final server = FakeMindServerService(
        responses: const IMapConst({
          'create-agent': {'success': true},
        }),
      );

      await runCreateAgent(
        buildContainerOf(server),
        settings: const {'port': 25565},
        profile: null,
      );

      expect(
        server.emittedEvents,
        equals([
          [
            'create-agent',
            {'port': 25565},
          ],
        ]),
      );
    });
  });

  group('runJoinWorld with no server', () {
    test('gives a refusal', () async {
      final server = FakeMindServerService(isConnected: false);

      final creation = await runJoinWorld(
        buildContainerOf(server),
        const GameWorld(
          host: '127.0.0.1',
          port: 55916,
          name: 'New World',
          version: null,
        ),
      );

      expect(
        creation,
        equals(const AgentCreation.refused(refusalReason: null)),
      );
    });
  });
}
