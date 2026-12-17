// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'schema_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(_patternSchema)
final _patternSchemaProvider = _PatternSchemaProvider._();

final class _PatternSchemaProvider
    extends $FunctionalProvider<AsyncValue<Object?>, Object?, FutureOr<Object?>>
    with $FutureModifier<Object?>, $FutureProvider<Object?> {
  _PatternSchemaProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'_patternSchemaProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$_patternSchemaHash();

  @$internal
  @override
  $FutureProviderElement<Object?> $createElement($ProviderPointer pointer) =>
      $FutureProviderElement(pointer);

  @override
  FutureOr<Object?> create(Ref ref) {
    return _patternSchema(ref);
  }
}

String _$_patternSchemaHash() => r'0053e779f2936bf29df9a924572f90f61a9ad1e0';

@ProviderFor(stepShapes)
final stepShapesProvider = StepShapesProvider._();

final class StepShapesProvider
    extends
        $FunctionalProvider<
          AsyncValue<IList<StepShape>>,
          IList<StepShape>,
          FutureOr<IList<StepShape>>
        >
    with $FutureModifier<IList<StepShape>>, $FutureProvider<IList<StepShape>> {
  StepShapesProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'stepShapesProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$stepShapesHash();

  @$internal
  @override
  $FutureProviderElement<IList<StepShape>> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<IList<StepShape>> create(Ref ref) {
    return stepShapes(ref);
  }
}

String _$stepShapesHash() => r'c0d7f4a95d0df527eff67d6a639867da789ec73c';

@ProviderFor(brickShapes)
final brickShapesProvider = BrickShapesProvider._();

final class BrickShapesProvider
    extends
        $FunctionalProvider<
          AsyncValue<IList<BrickShape>>,
          IList<BrickShape>,
          FutureOr<IList<BrickShape>>
        >
    with
        $FutureModifier<IList<BrickShape>>,
        $FutureProvider<IList<BrickShape>> {
  BrickShapesProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'brickShapesProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$brickShapesHash();

  @$internal
  @override
  $FutureProviderElement<IList<BrickShape>> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<IList<BrickShape>> create(Ref ref) {
    return brickShapes(ref);
  }
}

String _$brickShapesHash() => r'3420472a0b6d4b6d4235c31ad237f0e1df50f543';
