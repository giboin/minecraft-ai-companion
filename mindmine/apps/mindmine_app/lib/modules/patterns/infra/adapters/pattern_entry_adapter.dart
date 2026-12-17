import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_step.dart';

const _docKey = 'doc';
const _noDoc = '';
const _stepKeys = ISetConst({'type', 'optional', 'trees'});

const ownerKeys = {
  PatternOwner.library: 'library',
  PatternOwner.defaults: 'default',
  PatternOwner.shared: 'shared',
  PatternOwner.agent: 'bot',
};

IList<PatternEntry> adaptPatterns(Object? response) => switch (response) {
  {'patterns': final List<Object?> patterns} =>
    patterns.map(adaptPatternEntry).nonNulls.toIList(),
  _ => const IList.empty(),
};

PatternEntry? adaptPatternEntry(Object? json) {
  if (json case {
    'name': final String name,
    'doc': final String doc,
    'owner': final String ownerKey,
  }) {
    final owner = _ownerOf(ownerKey);

    return owner == null
        ? null
        : PatternEntry(
            name: name,
            doc: doc,
            owner: owner,
            agentName: switch (json['bot']) {
              final String agentName => agentName,
              _ => null,
            },
            parameters: _adaptParameters(json['params']),
            example: switch (json['example']) {
              final String example => example,
              _ => null,
            },
            steps: switch (json['steps']) {
              final List<Object?> steps =>
                steps.map(_adaptStep).nonNulls.toIList(),
              _ => const IList.empty(),
            },
            problems: switch (json) {
              {'problems': null} => null,
              _ => adaptProblems(json['problems']),
            },
          );
  }

  return null;
}

PatternOwner? _ownerOf(String key) => ownerKeys.entries
    .where((owner) => owner.value == key)
    .map((owner) => owner.key)
    .firstOrNull;

IList<PatternProblem> adaptProblems(Object? json) => switch (json) {
  final List<Object?> problems =>
    problems
        .map(
          (problem) => switch (problem) {
            {'path': final String path, 'message': final String message} =>
              PatternProblem(path: path, message: message),
            _ => null,
          },
        )
        .nonNulls
        .toIList(),
  _ => const IList.empty(),
};

IList<PatternParameter> _adaptParameters(Object? json) => switch (json) {
  final Map<String, Object?> parameters =>
    parameters.entries
        .map((parameter) => _adaptParameter(parameter.key, parameter.value))
        .nonNulls
        .toIList(),
  _ => const IList.empty(),
};

PatternParameter? _adaptParameter(String name, Object? json) {
  final doc = switch (json) {
    {_docKey: final String parameterDoc} => parameterDoc,
    _ => _noDoc,
  };

  return switch (json) {
    {'choices': final List<Object?> choices} => ChoiceParameter(
      name: name,
      doc: doc,
      defaultValue: switch (json['default']) {
        final String value => value,
        _ => null,
      },
      choices: choices.whereType<String>().toIList(),
    ),
    {'min': final int minimum, 'max': final int maximum} => NumberParameter(
      name: name,
      doc: doc,
      defaultValue: switch (json['default']) {
        final int value => value,
        _ => null,
      },
      minimum: minimum,
      maximum: maximum,
    ),
    final Map<String, Object?> flag => FlagParameter(
      name: name,
      doc: doc,
      defaultValue: switch (flag['default']) {
        final bool value => value,
        _ => null,
      },
    ),
    _ => null,
  };
}

PatternStep? _adaptStep(Object? json) => switch (json) {
  {'type': final String type} when json is Map<String, Object?> => PatternStep(
    type: type,
    fields: json.entries
        .where((field) => !_stepKeys.contains(field.key))
        .where((field) => field.value != null)
        .map(
          (field) =>
              PatternStepField(name: field.key, value: _fieldText(field.value)),
        )
        .toIList(),
    isOptional: json['optional'] == true,
  ),
  _ => null,
};

String _fieldText(Object? value) => switch (value) {
  final String text => text,
  _ => jsonEncode(value),
};
