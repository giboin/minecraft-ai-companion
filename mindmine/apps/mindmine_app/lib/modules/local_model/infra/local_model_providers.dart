import 'dart:async';

import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';
import 'package:mindmine/modules/local_model/domain/models/model_server_state.dart';
import 'package:mindmine/modules/local_model/infra/model_file_picker.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_providers.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'local_model_providers.g.dart';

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

@riverpod
class SelectedModelName extends _$SelectedModelName {
  @override
  String? build() =>
      ref.watch(localStorageServiceProvider).readSelectedModelName();

  void select(String name) {
    ref.read(localStorageServiceProvider).writeSelectedModelName(name);
    state = name;
  }
}

@riverpod
Future<LocalModel?> selectedModel(Ref ref) async {
  final models = await ref.watch(localModelsProvider.future);
  final selectedName = ref.watch(selectedModelNameProvider);

  LocalModel? modelNamed(String? name) =>
      models.firstWhereOrNull((model) => model.name == name);

  return modelNamed(selectedName) ??
      modelNamed(modelNameOfFile(recommendedModelFileName)) ??
      models.firstOrNull;
}

@riverpod
class ModelDownloadProgress extends _$ModelDownloadProgress {
  @override
  ModelDownload? build() => null;

  // ignore: use_setters_to_change_properties, a mutation gives it to forEach
  void show(ModelDownload? download) => state = download;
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
  final model = await ref.watch(selectedModelProvider.future);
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
