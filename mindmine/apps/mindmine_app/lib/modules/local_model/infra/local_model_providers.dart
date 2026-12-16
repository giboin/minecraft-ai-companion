import 'dart:async';

import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/local_model/domain/models/bots_model.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';
import 'package:mindmine/modules/local_model/domain/models/model_server_state.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/infra/adapters/bots_model_adapter.dart';
import 'package:mindmine/modules/local_model/infra/adapters/model_sources_adapter.dart';
import 'package:mindmine/modules/local_model/infra/model_file_picker.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'local_model_providers.g.dart';

const _modelSourcesPath = '/model_sources.json';

@Riverpod(keepAlive: true)
ModelFilesService modelFilesService(Ref _) =>
    throw StateError('The bootstrap of the app gives the model files service');

@Riverpod(keepAlive: true)
ModelServerService modelServerService(Ref _) =>
    throw StateError('The bootstrap of the app gives the model server service');

@riverpod
ModelFilePicker modelFilePicker(Ref _) => pickModelFile;

@riverpod
class LocalModels extends _$LocalModels {
  @override
  Future<IList<LocalModel>> build() =>
      ref.watch(modelFilesServiceProvider).readModels();

  Future<void> reload() async {
    state = AsyncData(await ref.read(modelFilesServiceProvider).readModels());
  }
}

// ignore: mindmine_lints/avoid_comments, a workaround
// A request to an offline MindServer fails at once: the provider waits for the
// connection, and builds again when it comes.
@riverpod
class SavedBotsModel extends _$SavedBotsModel {
  @override
  Future<BotsModel> build() async {
    final isConnected = ref.watch(mindServerConnectionProvider).value ?? false;
    if (!isConnected) return Completer<BotsModel>().future;

    return adaptBotsModel(
      await ref
          .watch(mindServerServiceProvider)
          .request('get-model', const IList.empty()),
    );
  }

  void refresh() => ref.invalidateSelf();
}

@riverpod
Future<ModelSources> modelSources(Ref ref) async => adaptModelSources(
  await ref.watch(mindServerServiceProvider).readText(_modelSourcesPath),
);

// ignore: mindmine_lints/avoid_comments, a workaround
// A wrong address fails again at each retry: the player submits it again.
Duration? _noRetry(int _, Object _) => null;

@Riverpod(retry: _noRetry)
Future<IList<String>> serverModels(Ref ref, String address) async =>
    adaptServerModels(
      await ref
          .watch(mindServerServiceProvider)
          .request('list-server-models', [address].lock),
    );

@riverpod
Future<LocalModel?> selectedModel(Ref ref) async {
  final modelsFuture = ref.watch(localModelsProvider.future);
  final sourcesFuture = ref.watch(modelSourcesProvider.future);
  final models = await modelsFuture;
  final choice = (await ref.watch(savedBotsModelProvider.future)).choice;
  if (choice is! AppModelChoice) return null;
  final recommendedFile = await _recommendedFile(sourcesFuture);

  return models.firstWhereOrNull((model) => model.name == choice.modelName) ??
      models.firstWhereOrNull(
        (model) => recommendedFile?.isFileOf(model.name) ?? false,
      ) ??
      models.firstOrNull;
}

@riverpod
KnownModel? recommendedModel(Ref ref) =>
    ref.watch(modelSourcesProvider).value?.recommendedModel;

@riverpod
typedef ModelDownloadInProgress = ({String modelName, ModelDownload download});

@riverpod
class ModelDownloadProgress extends _$ModelDownloadProgress {
  @override
  ModelDownloadInProgress? build() => null;

  // ignore: use_setters_to_change_properties, a mutation gives it to forEach
  void show(ModelDownloadInProgress? progress) => state = progress;
}

@riverpod
class ModelServerRestarts extends _$ModelServerRestarts {
  @override
  int build() => 0;

  void restart() => state++;
}

@riverpod
Stream<ModelServerState> modelServer(Ref ref) async* {
  ref.watch(modelServerRestartsProvider);
  // ignore: mindmine_lints/avoid_comments, a workaround
  // A reload of the choice keeps its last model: the server keeps running.
  final (model, hasModel) = ref.watch(
    selectedModelProvider.select(
      (selectedModel$) => (selectedModel$.value, selectedModel$.hasValue),
    ),
  );
  if (!hasModel) return;
  if (model == null) {
    yield const ModelServerStopped();

    return;
  }

  final service = ref.watch(modelServerServiceProvider);
  ref.onDispose(() => unawaited(service.stop()));
  yield ModelServerStarting(model);
  try {
    await service.start(model.path);
    yield ModelServerReady(model);
    await service.waitForExit();
  } on ModelServerPortBusyException {
    yield ModelServerPortBusy(model);
  } on ModelServerException catch (exception) {
    yield ModelServerFailed(model, reason: exception.lastLogLine);
  }
}

// ignore: mindmine_lints/avoid_comments, a workaround
// Without the list of the bot, the first model starts all the same.
Future<KnownModelFile?> _recommendedFile(
  Future<ModelSources> sourcesFuture,
) async {
  try {
    return (await sourcesFuture).recommendedModel?.file;
  } on Object {
    return null;
  }
}
