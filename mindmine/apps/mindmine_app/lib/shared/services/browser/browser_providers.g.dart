// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'browser_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(browserOpener)
final browserOpenerProvider = BrowserOpenerProvider._();

final class BrowserOpenerProvider
    extends $FunctionalProvider<BrowserOpener, BrowserOpener, BrowserOpener>
    with $Provider<BrowserOpener> {
  BrowserOpenerProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'browserOpenerProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$browserOpenerHash();

  @$internal
  @override
  $ProviderElement<BrowserOpener> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  BrowserOpener create(Ref ref) {
    return browserOpener(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(BrowserOpener value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<BrowserOpener>(value),
    );
  }
}

String _$browserOpenerHash() => r'60787791c76a5e08410f3366d72efe3f79b9bef7';
