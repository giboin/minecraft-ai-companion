// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'bot_server_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(botServerService)
final botServerServiceProvider = BotServerServiceProvider._();

final class BotServerServiceProvider
    extends
        $FunctionalProvider<
          BotServerService,
          BotServerService,
          BotServerService
        >
    with $Provider<BotServerService> {
  BotServerServiceProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'botServerServiceProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$botServerServiceHash();

  @$internal
  @override
  $ProviderElement<BotServerService> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  BotServerService create(Ref ref) {
    return botServerService(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(BotServerService value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<BotServerService>(value),
    );
  }
}

String _$botServerServiceHash() => r'76a38139396e9465c1eff3b0f26e10000ccf2863';

@ProviderFor(BotServerRestarts)
final botServerRestartsProvider = BotServerRestartsProvider._();

final class BotServerRestartsProvider
    extends $NotifierProvider<BotServerRestarts, int> {
  BotServerRestartsProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'botServerRestartsProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$botServerRestartsHash();

  @$internal
  @override
  BotServerRestarts create() => BotServerRestarts();

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(int value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<int>(value),
    );
  }
}

String _$botServerRestartsHash() => r'12e860ce5c3f52b8b9b29fe7fb3cbcf041aa1605';

abstract class _$BotServerRestarts extends $Notifier<int> {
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

@ProviderFor(botServer)
final botServerProvider = BotServerProvider._();

final class BotServerProvider
    extends
        $FunctionalProvider<
          AsyncValue<BotServerState>,
          BotServerState,
          Stream<BotServerState>
        >
    with $FutureModifier<BotServerState>, $StreamProvider<BotServerState> {
  BotServerProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'botServerProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$botServerHash();

  @$internal
  @override
  $StreamProviderElement<BotServerState> $createElement(
    $ProviderPointer pointer,
  ) => $StreamProviderElement(pointer);

  @override
  Stream<BotServerState> create(Ref ref) {
    return botServer(ref);
  }
}

String _$botServerHash() => r'840c4437057168c9d445531dca4e63c91e44c8d1';
