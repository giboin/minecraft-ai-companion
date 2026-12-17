import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/problem_cause.dart';

const _unknownNameCode = 'unknown_name';
const _invalidChoiceCode = 'invalid_choice';
const _outOfRangeCode = 'out_of_range';
const _wrongTypeCode = 'wrong_type';
const _missingValueCode = 'missing_value';
const _callsItselfCode = 'calls_itself';
const _tooBigCode = 'too_big';
const _notBuiltCode = 'not_built';
const _nameTakenCode = 'name_taken';
const _inPatternCode = 'in_pattern';
const _codeKey = 'code';
const _nameKey = 'name';
const _expectedKey = 'expected';
const _knownKey = 'known';
const _valueKey = 'value';
const _choicesKey = 'choices';
const _minKey = 'min';
const _maxKey = 'max';
const _parameterKey = 'parameter';
const _chainKey = 'chain';
const _structureKey = 'structure';
const _limitKey = 'limit';
const _patternKey = 'pattern';
const _problemKey = 'problem';
const _pathKey = 'path';
const _messageKey = 'message';
const _withKey = 'with';
const _actualKey = 'actual';
const _botKey = 'bot';

const _nameKinds = {
  'block': NameKind.block,
  'item': NameKind.item,
  'game_name': NameKind.gameName,
  'brick': NameKind.brick,
  'pattern': NameKind.pattern,
  'structure': NameKind.structure,
  'mark': NameKind.mark,
  'parameter': NameKind.parameter,
  'step_type': NameKind.stepType,
  'legend_key': NameKind.legendKey,
  'bot': NameKind.bot,
};

IList<PatternProblem> adaptProblems(Object? json) => switch (json) {
  final List<Object?> problems => problems.map(adaptProblem).nonNulls.toIList(),
  _ => const IList.empty(),
};

PatternProblem? adaptProblem(Object? json) => switch (json) {
  {_pathKey: final String path, _messageKey: final String message} =>
    PatternProblem(
      path: path,
      message: message,
      cause: _causeOf(json),
      values: _valuesOf(json),
    ),
  _ => null,
};

ProblemCause _causeOf(Object json) => switch ((_field(json, _codeKey), json)) {
  (
    _unknownNameCode,
    {
      _nameKey: final String name,
      _expectedKey: final String expected,
      _knownKey: final List<Object?> known,
    },
  )
      when _nameKinds.containsKey(expected) =>
    UnknownName(
      name: name,
      expected: _nameKinds[expected]!,
      actual: _nameKinds[_field(json, _actualKey)],
      known: known.whereType<String>().toIList(),
    ),
  (
    _invalidChoiceCode,
    {_valueKey: final String value, _choicesKey: final List<Object?> choices},
  ) =>
    InvalidChoice(
      value: value,
      choices: choices.whereType<String>().toIList(),
      parameter: _field(json, _parameterKey),
    ),
  (
    _outOfRangeCode,
    {
      _valueKey: final num value,
      _minKey: final num min,
      _maxKey: final num max,
    },
  ) =>
    OutOfRange(
      value: value,
      min: min,
      max: max,
      parameter: _field(json, _parameterKey),
    ),
  (_wrongTypeCode, {_expectedKey: final String expected}) => switch (ValueKind
      .values
      .asNameMap()[expected]) {
    final kind? => WrongType(
      expected: kind,
      parameter: _field(json, _parameterKey),
    ),
    null => const UntypedCause(),
  },
  (_missingValueCode, {_parameterKey: final String parameter}) => MissingValue(
    parameter: parameter,
  ),
  (_callsItselfCode, {_chainKey: final List<Object?> chain}) => CallsItself(
    chain: chain.whereType<String>().toIList(),
  ),
  (
    _tooBigCode,
    {
      _structureKey: final String structure,
      _limitKey: final String limit,
      _maxKey: final int max,
    },
  ) =>
    switch (SizeLimit.values.asNameMap()[limit]) {
      final known? => TooBig(structure: structure, limit: known, max: max),
      null => const UntypedCause(),
    },
  (_notBuiltCode, {_structureKey: final String structure}) => NotBuilt(
    structure: structure,
  ),
  (_nameTakenCode, {_nameKey: final String name}) => NameTaken(
    name: name,
    agentName: _field(json, _botKey),
  ),
  (
    _inPatternCode,
    {
      _patternKey: final String pattern,
      _problemKey: final Map<Object?, Object?> inner,
    },
  ) =>
    switch (adaptProblem(inner)) {
      final problem? => InPattern(pattern: pattern, problem: problem),
      null => const UntypedCause(),
    },
  _ => const UntypedCause(),
};

String? _field(Object json, String key) => switch (json) {
  final Map<Object?, Object?> map => switch (map[key]) {
    final String value => value,
    _ => null,
  },
  _ => null,
};

IMap<String, String> _valuesOf(Object json) => switch (json) {
  {_withKey: final Map<Object?, Object?> values} => {
    for (final MapEntry(:key, :value) in values.entries)
      if ((key, value) case (final String name, final Object known))
        name: '$known',
  }.lock,
  _ => const IMap.empty(),
};
