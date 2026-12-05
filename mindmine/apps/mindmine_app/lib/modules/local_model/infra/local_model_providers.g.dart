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

@ProviderFor(SelectedModelName)
final selectedModelNameProvider = SelectedModelNameProvider._();

final class SelectedModelNameProvider
    extends $NotifierProvider<SelectedModelName, String?> {
  SelectedModelNameProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'selectedModelNameProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$selectedModelNameHash();

  @$internal
  @override
  SelectedModelName create() => SelectedModelName();

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(String? value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<String?>(value),
    );
  }
}

String _$selectedModelNameHash() => r'01a0c31a8598967484cfd36d74e564ebec28bcb3';

abstract class _$SelectedModelName extends $Notifier<String?> {
  String? build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref = this.ref as $Ref<String?, String?>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<String?, String?>,
              String?,
              Object?,
              Object?
            >;
    return element.handleCreate(ref, build);
  }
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

String _$selectedModelHash() => r'cfbd370cbd00a03f7b5a829d92ae680abf2d8b88';

@ProviderFor(ModelDownloadProgress)
final modelDownloadProgressProvider = ModelDownloadProgressProvider._();

final class ModelDownloadProgressProvider
    extends $NotifierProvider<ModelDownloadProgress, ModelDownload?> {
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
  Override overrideWithValue(ModelDownload? value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<ModelDownload?>(value),
    );
  }
}

String _$modelDownloadProgressHash() =>
    r'0ea9cbbfae1e090cc225ffbe1734aa006f34b521';

abstract class _$ModelDownloadProgress extends $Notifier<ModelDownload?> {
  ModelDownload? build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref = this.ref as $Ref<ModelDownload?, ModelDownload?>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<ModelDownload?, ModelDownload?>,
              ModelDownload?,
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

String _$modelServerHash() => r'fc403621bc23f3bf2a57b6f5d0475bd8c1bb5f1d';
