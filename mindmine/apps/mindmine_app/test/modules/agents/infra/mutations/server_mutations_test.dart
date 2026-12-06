import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/provider_container.dart';

FakeMindServerService _serverAnswering(String event, Object response) =>
    FakeMindServerService(responses: IMap({event: response}));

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
    test('sends the settings with the name and the persona', () async {
      final server = _serverAnswering('create-agent', {'success': true});

      final creation = await runCreateAgent(
        buildContainerOf(server),
        settings: const {'port': 25565},
        name: 'max',
        persona: ' A quiet companion. ',
      );

      expect(creation, equals(const AgentReply.accepted()));
      expect(
        server.emittedEvents,
        equals([
          [
            'create-agent',
            {
              'port': 25565,
              'profile': {'name': 'max', 'persona': 'A quiet companion.'},
            },
          ],
        ]),
      );
    });

    test('leaves an empty persona to the server', () async {
      final server = _serverAnswering('create-agent', {'success': true});

      await runCreateAgent(
        buildContainerOf(server),
        settings: const {},
        name: 'max',
        persona: '',
      );

      expect(
        server.emittedEvents,
        equals([
          [
            'create-agent',
            {
              'profile': {'name': 'max'},
            },
          ],
        ]),
      );
    });

    test('gives the reason of a refusal of the server', () async {
      final server = _serverAnswering('create-agent', {
        'success': false,
        'error': 'Spawn failed',
      });

      final creation = await runCreateAgent(
        buildContainerOf(server),
        settings: const {},
        name: 'max',
        persona: '',
      );

      expect(
        creation,
        equals(const AgentReply.refused(refusalReason: 'Spawn failed')),
      );
    });
  });

  group('runRenameAgent', () {
    test('sends the old and the new name', () async {
      final server = _serverAnswering('rename-agent', {'success': true});

      final renaming = await runRenameAgent(
        buildContainerOf(server),
        agentName: 'andy',
        newName: 'max',
      );

      expect(renaming, equals(const AgentReply.accepted()));
      expect(
        server.emittedEvents,
        equals([
          ['rename-agent', 'andy', 'max'],
        ]),
      );
    });

    test('gives a name refusal of the server', () async {
      final server = _serverAnswering('rename-agent', {
        'success': false,
        'reason': 'name_invalid',
        'error': 'A name has 3 to 16 letters, digits or underscores.',
      });

      final renaming = await runRenameAgent(
        buildContainerOf(server),
        agentName: 'andy',
        newName: 'a b',
      );

      expect(renaming.nameRefusal, equals(NameRefusal.invalid));
    });
  });

  group('runJoinWorld', () {
    test('sends the address of the world', () async {
      final server = _serverAnswering('join-world', {'success': true});

      final join = await runJoinWorld(
        buildContainerOf(server),
        host: '127.0.0.1',
        port: 55916,
      );

      expect(join, equals(const AgentReply.accepted()));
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

    test('gives a refusal with no server', () async {
      final server = FakeMindServerService(isConnected: false);

      final join = await runJoinWorld(
        buildContainerOf(server),
        host: '127.0.0.1',
        port: 55916,
      );

      expect(join, equals(const AgentReply.refused(refusalReason: null)));
    });
  });
}
