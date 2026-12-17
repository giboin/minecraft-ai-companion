import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/parameter_kind.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

const _exampleArgumentsKey = 'exampleArgs';
const _firstMinimum = 1;
const flagTrueText = 'true';
const flagFalseText = 'false';
const noValueText = '';

ParameterKind parameterKindOf(ParameterDocument parameter) => switch ((
  parameter.containsKey(choicesKey),
  parameter.containsKey(minimumKey),
)) {
  (true, _) => .choice,
  (false, true) => .number,
  (false, false) => .flag,
};

ParameterDocument newParameterOf(ParameterKind kind) => switch (kind) {
  .number => newParameter,
  .choice => const IMapConst({choicesKey: <Object?>[]}),
  .flag => const IMapConst({defaultKey: true}),
};

ParameterDocument withParameterKind(
  ParameterDocument parameter,
  ParameterKind kind,
) => switch ((parameterKindOf(parameter) == kind, parameter[docKey])) {
  (true, _) => parameter,
  (false, final String doc) => newParameterOf(kind).add(docKey, doc),
  (false, _) => newParameterOf(kind),
};

ParameterDocument withDefault(ParameterDocument parameter, Object? value) =>
    value == null
    ? parameter.remove(defaultKey)
    : parameter.add(defaultKey, value);

ParameterDocument withChoiceAdded(ParameterDocument parameter, String choice) {
  final choices = parameterChoices(parameter);
  final trimmed = choice.trim();

  return trimmed.isEmpty || choices.contains(trimmed)
      ? parameter
      : parameter.add(choicesKey, choices.add(trimmed).unlock);
}

ParameterDocument withChoiceRemoved(
  ParameterDocument parameter,
  String choice,
) {
  final kept = parameter.add(
    choicesKey,
    parameterChoices(parameter).remove(choice).unlock,
  );

  return parameter[defaultKey] == choice ? kept.remove(defaultKey) : kept;
}

IMap<String, Object?> exampleArgumentsOf(PatternDocument document) =>
    switch (document[_exampleArgumentsKey]) {
      final Map<String, Object?> arguments => arguments.lock,
      _ => const IMap.empty(),
    };

PatternDocument withExampleArguments(
  PatternDocument document,
  IMap<String, Object?> arguments,
) => arguments.isEmpty
    ? document.remove(_exampleArgumentsKey)
    : document.add(_exampleArgumentsKey, arguments.unlock);

PatternDocument withParametersAndExamples(
  PatternDocument document,
  IMap<String, ParameterDocument> parameters,
) => withExampleArguments(
  withParameters(document, parameters),
  exampleArgumentsOf(document).where((name, _) => parameters.containsKey(name)),
);

Object? typedValue(ParameterKind kind, String text) => switch (kind) {
  .number => int.tryParse(text.trim()) ?? text.trim(),
  .flag => text == flagTrueText,
  .choice => text,
};

Object? firstValueOf(ParameterDocument parameter) =>
    parameter[defaultKey] ??
    switch (parameterKindOf(parameter)) {
      .number => parameter[minimumKey] ?? _firstMinimum,
      .choice => parameterChoices(parameter).firstOrNull,
      .flag => true,
    };

String valueText(Object? value) => switch (value) {
  final written? => '$written',
  null => noValueText,
};

Object? typedArgument(ParameterKind kind, String text) =>
    text.trim().isEmpty ? null : typedValue(kind, text);
