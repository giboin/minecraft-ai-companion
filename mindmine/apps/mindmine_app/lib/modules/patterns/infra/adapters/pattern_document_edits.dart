import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';

typedef StepDocument = IMap<String, Object?>;
typedef ParameterDocument = IMap<String, Object?>;

const docKey = 'doc';
const choicesKey = 'choices';
const minimumKey = 'min';
const defaultKey = 'default';
const maximumKey = 'max';
const exampleKey = 'example';
const _stepsKey = 'steps';
const _parametersKey = 'params';
const stepTypeKey = 'type';
const stepOptionalKey = 'optional';
const _parameterReference = '=';

const _noText = '';
const _choiceSeparator = ', ';
const _trueText = 'true';
const _falseText = 'false';

const _encoder = JsonEncoder.withIndent('  ');

String documentText(PatternDocument document) =>
    _encoder.convert(document.unlock);

PatternDocument? parseDocument(String text) {
  try {
    return switch (jsonDecode(text)) {
      final Map<String, Object?> document => document.lock,
      _ => null,
    };
  } on FormatException {
    return null;
  }
}

String textOf(PatternDocument document, String key) => switch (document[key]) {
  final String text => text,
  _ => _noText,
};

PatternDocument withText(PatternDocument document, String key, String text) =>
    text.isEmpty && key == exampleKey
    ? document.remove(key)
    : document.add(key, text);

IList<StepDocument> stepsOf(PatternDocument document) =>
    switch (document[_stepsKey]) {
      final List<Object?> steps =>
        steps
            .whereType<Map<String, Object?>>()
            .map((step) => step.lock)
            .toIList(),
      _ => const IList.empty(),
    };

PatternDocument withSteps(
  PatternDocument document,
  IList<StepDocument> steps,
) => document.add(_stepsKey, steps.map((step) => step.unlock).toList());

StepDocument newStep(StepShape shape) => {
  stepTypeKey: shape.type,
  for (final required in shape.fields.where((field) => field.isRequired))
    required.name: _emptyValue(required),
}.lock;

Object? _emptyValue(StepFieldShape field) =>
    switch ((field.isNullable, field.kind)) {
      (true, _) || (false, .other) => null,
      (false, .text) => _noText,
      (false, .integer || .number) => 1,
      (false, .flag) => false,
      (false, .choice) => field.choices.firstOrNull,
    };

String fieldText(StepDocument step, String name) => switch (step[name]) {
  null => _noText,
  final value => '$value',
};

StepDocument withFieldText(
  StepDocument step,
  StepFieldShape field,
  String text,
) => step.add(field.name, _valueOf(field, text.trim()));

Object? _valueOf(StepFieldShape field, String text) {
  if (text.isEmpty) return field.isNullable ? null : _emptyValue(field);
  if (text.startsWith(_parameterReference)) return text;

  return switch (field.kind) {
    .integer => int.tryParse(text) ?? text,
    .number => num.tryParse(text) ?? text,
    .flag => text == _trueText,
    .text || .choice || .other => text,
  };
}

bool isOptionalStep(StepDocument step) => step[stepOptionalKey] == true;

StepDocument withOptional(StepDocument step, {required bool isOptional}) =>
    isOptional ? step.add(stepOptionalKey, true) : step.remove(stepOptionalKey);

IMap<String, ParameterDocument> parametersOf(PatternDocument document) =>
    switch (document[_parametersKey]) {
      final Map<String, Object?> parameters => {
        for (final MapEntry(:key, :value) in parameters.entries)
          if (value case final Map<String, Object?> parameter)
            key: parameter.lock,
      }.lock,
      _ => const IMap.empty(),
    };

PatternDocument withParameters(
  PatternDocument document,
  IMap<String, ParameterDocument> parameters,
) => parameters.isEmpty
    ? document.remove(_parametersKey)
    : document.add(
        _parametersKey,
        parameters
            .map((name, parameter) => MapEntry(name, parameter.unlock))
            .unlock,
      );

ParameterDocument withParameterText(
  ParameterDocument parameter,
  String key,
  String text,
) => switch ((key, int.tryParse(text.trim()))) {
  (docKey, _) => parameter.add(key, text),
  (choicesKey, _) => parameter.add(
    key,
    text
        .split(',')
        .map((choice) => choice.trim())
        .where((choice) => choice.isNotEmpty)
        .toList(),
  ),
  (_, final int number) => parameter.add(key, number),
  (_, _) when text.trim() == _trueText || text.trim() == _falseText =>
    parameter.add(key, text.trim() == _trueText),
  (_, _) when text.trim().isEmpty => parameter.remove(key),
  (_, _) => parameter.add(key, text.trim()),
};

const newParameter = IMapConst<String, Object?>({
  'default': 1,
  'min': 1,
  'max': 64,
});

IList<String> parameterKeys(ParameterDocument parameter) => switch ((
  parameter.containsKey(choicesKey),
  parameter.containsKey(minimumKey),
)) {
  (true, _) => const IListConst([defaultKey, choicesKey]),
  (false, true) => const IListConst([defaultKey, minimumKey, maximumKey]),
  (false, false) => const IListConst([defaultKey]),
};

String parameterText(ParameterDocument parameter, String key) =>
    switch (parameter[key]) {
      null => _noText,
      final List<Object?> choices => choices.join(_choiceSeparator),
      final value => value.toString(),
    };

IList<ParameterNameOption> choiceParameters(PatternDocument document) => [
  for (final MapEntry(:key, :value) in parametersOf(document).entries)
    if (value.containsKey(choicesKey))
      ParameterNameOption(
        name: '$_parameterReference$key',
        choices: parameterText(value, choicesKey),
      ),
].lock;

IList<String> parameterChoices(ParameterDocument parameter) =>
    switch (parameter[choicesKey]) {
      final List<Object?> choices => choices.whereType<String>().toIList(),
      _ => const IList.empty(),
    };
