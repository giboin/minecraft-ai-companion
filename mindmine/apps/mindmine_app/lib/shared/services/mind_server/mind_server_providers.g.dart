// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'mind_server_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(mindServerUri)
final mindServerUriProvider = MindServerUriProvider._();

final class MindServerUriProvider extends $FunctionalProvider<Uri, Uri, Uri>
    with $Provider<Uri> {
  MindServerUriProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'mindServerUriProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$mindServerUriHash();

  @$internal
  @override
  $ProviderElement<Uri> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  Uri create(Ref ref) {
    return mindServerUri(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(Uri value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<Uri>(value),
    );
  }
}

String _$mindServerUriHash() => r'33bbcffbfe2499f7684f32a94fea1897d1eee7da';

@ProviderFor(mindServerService)
final mindServerServiceProvider = MindServerServiceProvider._();

final class MindServerServiceProvider
    extends
        $FunctionalProvider<
          MindServerService,
          MindServerService,
          MindServerService
        >
    with $Provider<MindServerService> {
  MindServerServiceProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'mindServerServiceProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$mindServerServiceHash();

  @$internal
  @override
  $ProviderElement<MindServerService> $createElement(
    $ProviderPointer pointer,
  ) => $ProviderElement(pointer);

  @override
  MindServerService create(Ref ref) {
    return mindServerService(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(MindServerService value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<MindServerService>(value),
    );
  }
}

String _$mindServerServiceHash() => r'b17b7c7a91b2434244c64e1f7858601ed31f4179';

@ProviderFor(mindServerConnection)
final mindServerConnectionProvider = MindServerConnectionProvider._();

final class MindServerConnectionProvider
    extends $FunctionalProvider<AsyncValue<bool>, bool, Stream<bool>>
    with $FutureModifier<bool>, $StreamProvider<bool> {
  MindServerConnectionProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'mindServerConnectionProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$mindServerConnectionHash();

  @$internal
  @override
  $StreamProviderElement<bool> $createElement($ProviderPointer pointer) =>
      $StreamProviderElement(pointer);

  @override
  Stream<bool> create(Ref ref) {
    return mindServerConnection(ref);
  }
}

String _$mindServerConnectionHash() =>
    r'e0e7db2df55d1f0df54f934524d536df9ae72d65';
