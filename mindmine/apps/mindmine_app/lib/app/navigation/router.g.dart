// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'router.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(router)
final routerProvider = RouterFamily._();

final class RouterProvider
    extends $FunctionalProvider<GoRouter, GoRouter, GoRouter>
    with $Provider<GoRouter> {
  RouterProvider._({
    required RouterFamily super.from,
    required String? super.argument,
  }) : super(
         retry: null,
         name: r'routerProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$routerHash();

  @override
  String toString() {
    return r'routerProvider'
        ''
        '($argument)';
  }

  @$internal
  @override
  $ProviderElement<GoRouter> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  GoRouter create(Ref ref) {
    final argument = this.argument as String?;
    return router(ref, initialLocation: argument);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(GoRouter value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<GoRouter>(value),
    );
  }

  @override
  bool operator ==(Object other) {
    return other is RouterProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$routerHash() => r'f3122a542e8e13c2ab6fa5409d4f9cef408c609c';

final class RouterFamily extends $Family
    with $FunctionalFamilyOverride<GoRouter, String?> {
  RouterFamily._()
    : super(
        retry: null,
        name: r'routerProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  RouterProvider call({String? initialLocation}) =>
      RouterProvider._(argument: initialLocation, from: this);

  @override
  String toString() => r'routerProvider';
}

@ProviderFor(routingConfig)
final routingConfigProvider = RoutingConfigProvider._();

final class RoutingConfigProvider
    extends $FunctionalProvider<RoutingConfig, RoutingConfig, RoutingConfig>
    with $Provider<RoutingConfig> {
  RoutingConfigProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'routingConfigProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$routingConfigHash();

  @$internal
  @override
  $ProviderElement<RoutingConfig> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  RoutingConfig create(Ref ref) {
    return routingConfig(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(RoutingConfig value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<RoutingConfig>(value),
    );
  }
}

String _$routingConfigHash() => r'8ac8ec28cf918dcc5d34e69dba84cd301b69274c';
