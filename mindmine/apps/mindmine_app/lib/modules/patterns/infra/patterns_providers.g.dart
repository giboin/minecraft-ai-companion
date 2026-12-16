// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'patterns_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(Patterns)
final patternsProvider = PatternsProvider._();

final class PatternsProvider
    extends $AsyncNotifierProvider<Patterns, IList<PatternEntry>> {
  PatternsProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'patternsProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$patternsHash();

  @$internal
  @override
  Patterns create() => Patterns();
}

String _$patternsHash() => r'eefeedfc72679148d4e5b35eaf4acf8801cbf562';

abstract class _$Patterns extends $AsyncNotifier<IList<PatternEntry>> {
  FutureOr<IList<PatternEntry>> build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref =
        this.ref as $Ref<AsyncValue<IList<PatternEntry>>, IList<PatternEntry>>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<AsyncValue<IList<PatternEntry>>, IList<PatternEntry>>,
              AsyncValue<IList<PatternEntry>>,
              Object?,
              Object?
            >;
    return element.handleCreate(ref, build);
  }
}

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

String _$stepShapesHash() => r'5dc5e0115ff34eb851100f91794f490b82a096ca';

@ProviderFor(patternNames)
final patternNamesProvider = PatternNamesFamily._();

final class PatternNamesProvider
    extends
        $FunctionalProvider<
          AsyncValue<PatternNames>,
          PatternNames,
          FutureOr<PatternNames>
        >
    with $FutureModifier<PatternNames>, $FutureProvider<PatternNames> {
  PatternNamesProvider._({
    required PatternNamesFamily super.from,
    required String? super.argument,
  }) : super(
         retry: null,
         name: r'patternNamesProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$patternNamesHash();

  @override
  String toString() {
    return r'patternNamesProvider'
        ''
        '($argument)';
  }

  @$internal
  @override
  $FutureProviderElement<PatternNames> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<PatternNames> create(Ref ref) {
    final argument = this.argument as String?;
    return patternNames(ref, argument);
  }

  @override
  bool operator ==(Object other) {
    return other is PatternNamesProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$patternNamesHash() => r'7c45bbc919f31fedb10c0fcc27344f8ca171dbaa';

final class PatternNamesFamily extends $Family
    with $FunctionalFamilyOverride<FutureOr<PatternNames>, String?> {
  PatternNamesFamily._()
    : super(
        retry: null,
        name: r'patternNamesProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  PatternNamesProvider call(String? agentName) =>
      PatternNamesProvider._(argument: agentName, from: this);

  @override
  String toString() => r'patternNamesProvider';
}

@ProviderFor(patternDocument)
final patternDocumentProvider = PatternDocumentFamily._();

final class PatternDocumentProvider
    extends
        $FunctionalProvider<
          AsyncValue<PatternDocument?>,
          PatternDocument?,
          FutureOr<PatternDocument?>
        >
    with $FutureModifier<PatternDocument?>, $FutureProvider<PatternDocument?> {
  PatternDocumentProvider._({
    required PatternDocumentFamily super.from,
    required PatternEntry super.argument,
  }) : super(
         retry: null,
         name: r'patternDocumentProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$patternDocumentHash();

  @override
  String toString() {
    return r'patternDocumentProvider'
        ''
        '($argument)';
  }

  @$internal
  @override
  $FutureProviderElement<PatternDocument?> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<PatternDocument?> create(Ref ref) {
    final argument = this.argument as PatternEntry;
    return patternDocument(ref, argument);
  }

  @override
  bool operator ==(Object other) {
    return other is PatternDocumentProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$patternDocumentHash() => r'465a3fb201786899757edab05dec36e330f4159b';

final class PatternDocumentFamily extends $Family
    with $FunctionalFamilyOverride<FutureOr<PatternDocument?>, PatternEntry> {
  PatternDocumentFamily._()
    : super(
        retry: null,
        name: r'patternDocumentProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  PatternDocumentProvider call(PatternEntry entry) =>
      PatternDocumentProvider._(argument: entry, from: this);

  @override
  String toString() => r'patternDocumentProvider';
}

@ProviderFor(patternProblems)
final patternProblemsProvider = PatternProblemsFamily._();

final class PatternProblemsProvider
    extends
        $FunctionalProvider<
          AsyncValue<IList<PatternProblem>>,
          IList<PatternProblem>,
          FutureOr<IList<PatternProblem>>
        >
    with
        $FutureModifier<IList<PatternProblem>>,
        $FutureProvider<IList<PatternProblem>> {
  PatternProblemsProvider._({
    required PatternProblemsFamily super.from,
    required ({String documentText, String? agentName}) super.argument,
  }) : super(
         retry: null,
         name: r'patternProblemsProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$patternProblemsHash();

  @override
  String toString() {
    return r'patternProblemsProvider'
        ''
        '$argument';
  }

  @$internal
  @override
  $FutureProviderElement<IList<PatternProblem>> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<IList<PatternProblem>> create(Ref ref) {
    final argument =
        this.argument as ({String documentText, String? agentName});
    return patternProblems(
      ref,
      documentText: argument.documentText,
      agentName: argument.agentName,
    );
  }

  @override
  bool operator ==(Object other) {
    return other is PatternProblemsProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$patternProblemsHash() => r'2014419e060ab4699724ebcf39f39b9da073a96b';

final class PatternProblemsFamily extends $Family
    with
        $FunctionalFamilyOverride<
          FutureOr<IList<PatternProblem>>,
          ({String documentText, String? agentName})
        > {
  PatternProblemsFamily._()
    : super(
        retry: null,
        name: r'patternProblemsProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  PatternProblemsProvider call({
    required String documentText,
    required String? agentName,
  }) => PatternProblemsProvider._(
    argument: (documentText: documentText, agentName: agentName),
    from: this,
  );

  @override
  String toString() => r'patternProblemsProvider';
}

@ProviderFor(schematicFilePicker)
final schematicFilePickerProvider = SchematicFilePickerProvider._();

final class SchematicFilePickerProvider
    extends
        $FunctionalProvider<
          SchematicFilePicker,
          SchematicFilePicker,
          SchematicFilePicker
        >
    with $Provider<SchematicFilePicker> {
  SchematicFilePickerProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'schematicFilePickerProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$schematicFilePickerHash();

  @$internal
  @override
  $ProviderElement<SchematicFilePicker> $createElement(
    $ProviderPointer pointer,
  ) => $ProviderElement(pointer);

  @override
  SchematicFilePicker create(Ref ref) {
    return schematicFilePicker(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(SchematicFilePicker value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<SchematicFilePicker>(value),
    );
  }
}

String _$schematicFilePickerHash() =>
    r'97eca8e41be1e62ce8d7383d711d5106cd137349';
