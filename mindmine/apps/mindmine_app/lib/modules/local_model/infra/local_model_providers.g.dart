// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'local_model_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(modelFilesService)
final modelFilesServiceProvider = ModelFilesServiceProvider._();

final class ModelFilesServiceProvider
    extends
        $FunctionalProvider<
          ModelFilesService,
          ModelFilesService,
          ModelFilesService
        >
    with $Provider<ModelFilesService> {
  ModelFilesServiceProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'modelFilesServiceProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$modelFilesServiceHash();

  @$internal
  @override
  $ProviderElement<ModelFilesService> $createElement(
    $ProviderPointer pointer,
  ) => $ProviderElement(pointer);

  @override
  ModelFilesService create(Ref ref) {
    return modelFilesService(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(ModelFilesService value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<ModelFilesService>(value),
    );
  }
}

String _$modelFilesServiceHash() => r'330028d54568a481007124c51245baa891d83002';

@ProviderFor(modelServerService)
final modelServerServiceProvider = ModelServerServiceProvider._();

final class ModelServerServiceProvider
    extends
        $FunctionalProvider<
          ModelServerService,
          ModelServerService,
          ModelServerService
        >
    with $Provider<ModelServerService> {
  ModelServerServiceProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'modelServerServiceProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$modelServerServiceHash();

  @$internal
  @override
  $ProviderElement<ModelServerService> $createElement(
    $ProviderPointer pointer,
  ) => $ProviderElement(pointer);

  @override
  ModelServerService create(Ref ref) {
    return modelServerService(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(ModelServerService value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<ModelServerService>(value),
    );
  }
}

String _$modelServerServiceHash() =>
    r'b1a5afec36b8578c9825da7e1b217f1fb37b6867';

@ProviderFor(modelFilePicker)
final modelFilePickerProvider = ModelFilePickerProvider._();

final class ModelFilePickerProvider
    extends
        $FunctionalProvider<ModelFilePicker, ModelFilePicker, ModelFilePicker>
    with $Provider<ModelFilePicker> {
  ModelFilePickerProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'modelFilePickerProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$modelFilePickerHash();

  @$internal
  @override
  $ProviderElement<ModelFilePicker> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  ModelFilePicker create(Ref ref) {
    return modelFilePicker(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(ModelFilePicker value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<ModelFilePicker>(value),
    );
  }
}

String _$modelFilePickerHash() => r'9b7e50aee37765e8f6fa716e2785b3ba4de45455';

@ProviderFor(LocalModels)
final localModelsProvider = LocalModelsProvider._();

final class LocalModelsProvider
    extends $AsyncNotifierProvider<LocalModels, IList<LocalModel>> {
  LocalModelsProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'localModelsProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$localModelsHash();

  @$internal
  @override
  LocalModels create() => LocalModels();
}

String _$localModelsHash() => r'31d4266963a9566ebbdf329fd114ee3b854371ed';

abstract class _$LocalModels extends $AsyncNotifier<IList<LocalModel>> {
  FutureOr<IList<LocalModel>> build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref =
        this.ref as $Ref<AsyncValue<IList<LocalModel>>, IList<LocalModel>>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<AsyncValue<IList<LocalModel>>, IList<LocalModel>>,
              AsyncValue<IList<LocalModel>>,
              Object?,
              Object?
            >;
    return element.handleCreate(ref, build);
  }
}

@ProviderFor(SavedBotsModel)
final savedBotsModelProvider = SavedBotsModelProvider._();

final class SavedBotsModelProvider
    extends $AsyncNotifierProvider<SavedBotsModel, BotsModel> {
  SavedBotsModelProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'savedBotsModelProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$savedBotsModelHash();

  @$internal
  @override
  SavedBotsModel create() => SavedBotsModel();
}

String _$savedBotsModelHash() => r'aae6d02d1f48ffb801759034a6975f22812526fc';

abstract class _$SavedBotsModel extends $AsyncNotifier<BotsModel> {
  FutureOr<BotsModel> build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref = this.ref as $Ref<AsyncValue<BotsModel>, BotsModel>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<AsyncValue<BotsModel>, BotsModel>,
              AsyncValue<BotsModel>,
              Object?,
              Object?
            >;
    return element.handleCreate(ref, build);
  }
}

@ProviderFor(modelSources)
final modelSourcesProvider = ModelSourcesProvider._();

final class ModelSourcesProvider
    extends
        $FunctionalProvider<
          AsyncValue<ModelSources>,
          ModelSources,
          FutureOr<ModelSources>
        >
    with $FutureModifier<ModelSources>, $FutureProvider<ModelSources> {
  ModelSourcesProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'modelSourcesProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$modelSourcesHash();

  @$internal
  @override
  $FutureProviderElement<ModelSources> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<ModelSources> create(Ref ref) {
    return modelSources(ref);
  }
}

String _$modelSourcesHash() => r'066a8efd666e17cdd479f1b88922617a431a577e';

@ProviderFor(serverModels)
final serverModelsProvider = ServerModelsFamily._();

final class ServerModelsProvider
    extends
        $FunctionalProvider<
          AsyncValue<IList<String>>,
          IList<String>,
          FutureOr<IList<String>>
        >
    with $FutureModifier<IList<String>>, $FutureProvider<IList<String>> {
  ServerModelsProvider._({
    required ServerModelsFamily super.from,
    required String super.argument,
  }) : super(
         retry: _noRetry,
         name: r'serverModelsProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$serverModelsHash();

  @override
  String toString() {
    return r'serverModelsProvider'
        ''
        '($argument)';
  }

  @$internal
  @override
  $FutureProviderElement<IList<String>> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<IList<String>> create(Ref ref) {
    final argument = this.argument as String;
    return serverModels(ref, argument);
  }

  @override
  bool operator ==(Object other) {
    return other is ServerModelsProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$serverModelsHash() => r'0c713e099e52e5af59f38381fbab8c7240243317';

final class ServerModelsFamily extends $Family
    with $FunctionalFamilyOverride<FutureOr<IList<String>>, String> {
  ServerModelsFamily._()
    : super(
        retry: _noRetry,
        name: r'serverModelsProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  ServerModelsProvider call(String address) =>
      ServerModelsProvider._(argument: address, from: this);

  @override
  String toString() => r'serverModelsProvider';
}

@ProviderFor(selectedModel)
final selectedModelProvider = SelectedModelProvider._();

final class SelectedModelProvider
    extends
        $FunctionalProvider<
          AsyncValue<LocalModel?>,
          LocalModel?,
          FutureOr<LocalModel?>
        >
    with $FutureModifier<LocalModel?>, $FutureProvider<LocalModel?> {
  SelectedModelProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'selectedModelProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$selectedModelHash();

  @$internal
  @override
  $FutureProviderElement<LocalModel?> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<LocalModel?> create(Ref ref) {
    return selectedModel(ref);
  }
}

String _$selectedModelHash() => r'd41feede5f0cd31152b6fa3eb2343369843b7c15';

@ProviderFor(recommendedModel)
final recommendedModelProvider = RecommendedModelProvider._();

final class RecommendedModelProvider
    extends $FunctionalProvider<KnownModel?, KnownModel?, KnownModel?>
    with $Provider<KnownModel?> {
  RecommendedModelProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'recommendedModelProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$recommendedModelHash();

  @$internal
  @override
  $ProviderElement<KnownModel?> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  KnownModel? create(Ref ref) {
    return recommendedModel(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(KnownModel? value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<KnownModel?>(value),
    );
  }
}

String _$recommendedModelHash() => r'91776cac6f4670225574ea80b5a71d02704c409e';

@ProviderFor(ModelDownloadProgress)
final modelDownloadProgressProvider = ModelDownloadProgressProvider._();

final class ModelDownloadProgressProvider
    extends $NotifierProvider<ModelDownloadProgress, ModelDownloadInProgress?> {
  ModelDownloadProgressProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'modelDownloadProgressProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$modelDownloadProgressHash();

  @$internal
  @override
  ModelDownloadProgress create() => ModelDownloadProgress();

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(ModelDownloadInProgress? value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<ModelDownloadInProgress?>(value),
    );
  }
}

String _$modelDownloadProgressHash() =>
    r'8ee8257236f3d7536070ddbd7873df2d7aae96aa';

abstract class _$ModelDownloadProgress
    extends $Notifier<ModelDownloadInProgress?> {
  ModelDownloadInProgress? build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref =
        this.ref as $Ref<ModelDownloadInProgress?, ModelDownloadInProgress?>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<ModelDownloadInProgress?, ModelDownloadInProgress?>,
              ModelDownloadInProgress?,
              Object?,
              Object?
            >;
    return element.handleCreate(ref, build);
  }
}

@ProviderFor(ModelServerRestarts)
final modelServerRestartsProvider = ModelServerRestartsProvider._();

final class ModelServerRestartsProvider
    extends $NotifierProvider<ModelServerRestarts, int> {
  ModelServerRestartsProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'modelServerRestartsProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$modelServerRestartsHash();

  @$internal
  @override
  ModelServerRestarts create() => ModelServerRestarts();

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(int value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<int>(value),
    );
  }
}

String _$modelServerRestartsHash() =>
    r'5bc7e6e706517d5ac617ea06418fd6e40f8952f6';

abstract class _$ModelServerRestarts extends $Notifier<int> {
  int build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref = this.ref as $Ref<int, int>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<int, int>,
              int,
              Object?,
              Object?
            >;
    return element.handleCreate(ref, build);
  }
}

@ProviderFor(modelServer)
final modelServerProvider = ModelServerProvider._();

final class ModelServerProvider
    extends
        $FunctionalProvider<
          AsyncValue<ModelServerState>,
          ModelServerState,
          Stream<ModelServerState>
        >
    with $FutureModifier<ModelServerState>, $StreamProvider<ModelServerState> {
  ModelServerProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'modelServerProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$modelServerHash();

  @$internal
  @override
  $StreamProviderElement<ModelServerState> $createElement(
    $ProviderPointer pointer,
  ) => $StreamProviderElement(pointer);

  @override
  Stream<ModelServerState> create(Ref ref) {
    return modelServer(ref);
  }
}

String _$modelServerHash() => r'a0133a3f590bc9c78426d4f1de6eb11c537c9b32';
