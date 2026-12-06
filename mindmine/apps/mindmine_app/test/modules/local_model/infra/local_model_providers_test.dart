import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_server_state.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';

import '../../../helpers/local_model_fakes.dart';

const _gemma = LocalModel(name: 'gemma', path: '/models/gemma.gguf');
const _qwen = LocalModel(name: 'Qwen', path: '/models/Qwen.gguf');

List<ModelServerState> _listenToModelServer(ProviderContainer container) {
  final states = <ModelServerState>[];
  container.listen(modelServerProvider, (_, server$) {
    final state = server$.value;
    if (state != null) states.add(state);
  }, fireImmediately: true);

  return states;
}

void main() {
  group('selectedModel', () {
    test('gives the model that the bot keeps', () async {
      final container = buildLocalModelContainer(
        models: const [testLocalModel, _gemma].lock,
        mindServerService: buildModelMindServer(modelName: 'gemma'),
      );

      expect(
        await container.read(selectedModelProvider.future),
        equals(_gemma),
      );
    });

    test('gives the recommended model with no selection', () async {
      final container = buildLocalModelContainer(
        models: const [_qwen, testLocalModel, _gemma].lock,
      );

      expect(
        await container.read(selectedModelProvider.future),
        equals(testLocalModel),
      );
    });

    test('gives the first model with no recommended model', () async {
      final container = buildLocalModelContainer(
        models: const [_gemma, _qwen].lock,
        mindServerService: buildModelMindServer(modelName: 'deleted'),
      );

      expect(
        await container.read(selectedModelProvider.future),
        equals(_gemma),
      );
    });

    test('gives no model when the app has none', () async {
      final container = buildLocalModelContainer(models: const IList.empty());

      expect(await container.read(selectedModelProvider.future), isNull);
    });
  });

  group('modelServer', () {
    test('starts the server with the selected model', () async {
      final server = FakeModelServerService();
      final container = buildLocalModelContainer(modelServerService: server);

      final states = _listenToModelServer(container);
      await pumpEventQueue();

      expect(server.startedModelPaths, equals([testLocalModel.path]));
      expect(
        states,
        equals(const [
          ModelServerStarting(testLocalModel),
          ModelServerReady(testLocalModel),
        ]),
      );
    });

    test('starts no server with no model', () async {
      final server = FakeModelServerService();
      final container = buildLocalModelContainer(
        models: const IList.empty(),
        modelServerService: server,
      );

      final states = _listenToModelServer(container);
      await pumpEventQueue();

      expect(server.startedModelPaths, isEmpty);
      expect(states, equals(const [ModelServerStopped()]));
    });

    test('tells why the server did not start', () async {
      final container = buildLocalModelContainer(
        modelServerService: FakeModelServerService(
          startFailure: const ModelServerException('no port'),
        ),
      );

      final states = _listenToModelServer(container);
      await pumpEventQueue();

      expect(
        states.lastOrNull,
        equals(const ModelServerFailed(testLocalModel, reason: 'no port')),
      );
    });

    test('tells that another program uses the port', () async {
      final container = buildLocalModelContainer(
        modelServerService: FakeModelServerService(
          startFailure: const ModelServerPortBusyException(1234),
        ),
      );

      final states = _listenToModelServer(container);
      await pumpEventQueue();

      expect(
        states.lastOrNull,
        equals(const ModelServerPortBusy(testLocalModel)),
      );
    });

    test('tells why a ready server stopped', () async {
      final server = FakeModelServerService();
      final container = buildLocalModelContainer(modelServerService: server);

      final states = _listenToModelServer(container);
      await pumpEventQueue();
      server.exit('out of memory');
      await pumpEventQueue();

      expect(
        states.lastOrNull,
        equals(
          const ModelServerFailed(testLocalModel, reason: 'out of memory'),
        ),
      );
    });

    test('starts the server again when the selection changes', () async {
      final server = FakeModelServerService();
      final mindServer = buildModelMindServer();
      final container = buildLocalModelContainer(
        models: const [testLocalModel, _gemma].lock,
        modelServerService: server,
        mindServerService: mindServer,
      );

      _listenToModelServer(container);
      await pumpEventQueue();
      mindServer.respond('get-model', appModelAnswer('gemma'));
      container.read(savedBotsModelProvider.notifier).refresh();
      await pumpEventQueue();

      expect(
        server.startedModelPaths,
        equals([testLocalModel.path, _gemma.path]),
      );
      expect(server.stopCount, equals(1));
    });

    test('keeps the server running when the choice reloads', () async {
      final server = FakeModelServerService();
      final mindServer = buildModelMindServer(modelName: testLocalModel.name);
      final container = buildLocalModelContainer(
        modelServerService: server,
        mindServerService: mindServer,
      );

      _listenToModelServer(container);
      await pumpEventQueue();
      container.read(savedBotsModelProvider.notifier).refresh();
      await pumpEventQueue();
      mindServer.changeConnection(isConnected: false);
      await pumpEventQueue();

      expect(server.startedModelPaths, equals([testLocalModel.path]));
      expect(server.stopCount, isZero);
    });
  });

  group('savedBotsModel', () {
    test('asks the bot for the choice once the MindServer is online', () async {
      final mindServer = buildModelMindServer(modelName: 'gemma')
        ..changeConnection(isConnected: false);
      final container = buildLocalModelContainer(mindServerService: mindServer);
      container.listen(savedBotsModelProvider, (_, _) {});
      await pumpEventQueue();

      expect(container.read(savedBotsModelProvider).hasValue, isFalse);

      mindServer.changeConnection(isConnected: true);
      await pumpEventQueue();

      expect(
        container.read(savedBotsModelProvider).value?.choice.modelName,
        equals('gemma'),
      );
    });
  });
}
