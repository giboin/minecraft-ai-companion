// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'go_router_builder.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(goRouteBuilder)
final goRouteBuilderProvider = GoRouteBuilderProvider._();

final class GoRouteBuilderProvider
    extends $FunctionalProvider<GoRouteBuilder, GoRouteBuilder, GoRouteBuilder>
    with $Provider<GoRouteBuilder> {
  GoRouteBuilderProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'goRouteBuilderProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$goRouteBuilderHash();

  @$internal
  @override
  $ProviderElement<GoRouteBuilder> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  GoRouteBuilder create(Ref ref) {
    return goRouteBuilder(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(GoRouteBuilder value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<GoRouteBuilder>(value),
    );
  }
}

String _$goRouteBuilderHash() => r'c8de9e77d8dc365888402e8f19584e4e2d78b1fb';
