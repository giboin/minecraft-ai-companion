import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_server_state.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/local_model_fakes.dart';
import '../../../helpers/mocks.dart';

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
    test('gives the model that the player selected', () async {
      final storage = buildMockLocalStorageService();
      when(storage.readSelectedModelName).thenReturn('gemma');
      final container = buildLocalModelContainer(
        models: const [testLocalModel, _gemma].lock,
        localStorageService: storage,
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
      final storage = buildMockLocalStorageService();
      when(storage.readSelectedModelName).thenReturn('deleted');
      final container = buildLocalModelContainer(
        models: const [_gemma, _qwen].lock,
        localStorageService: storage,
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
      final container = buildLocalModelContainer(
        models: const [testLocalModel, _gemma].lock,
        modelServerService: server,
      );

      _listenToModelServer(container);
      await pumpEventQueue();
      container.read(selectedModelNameProvider.notifier).select('gemma');
      await pumpEventQueue();

      expect(
        server.startedModelPaths,
        equals([testLocalModel.path, _gemma.path]),
      );
      expect(server.stopCount, equals(1));
    });
  });
}
