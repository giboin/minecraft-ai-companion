import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/problem_cause.dart';

const _listSeparator = ', ';
const _chainSeparator = ' > ';
const _lineBreak = '\n';
const _space = ' ';
const _closeKinds = {NameKind.block, NameKind.item, NameKind.gameName};

extension PatternProblemText on PatternProblem {
  String text(AppLocalizations l10n) {
    final text = _causeText(l10n);
    if (values.isEmpty) return text;
    final named = values.entries
        .map((entry) => '${entry.key} ${entry.value}')
        .join(_listSeparator);

    return l10n.problemWithValues(text, named);
  }

  String _causeText(AppLocalizations l10n) => switch (cause) {
    UntypedCause() => message,
    UnknownName(:final name, :final expected, :final actual, :final known) => [
      if (actual == .item && expected == .block)
        l10n.problemItemNotBlock(name)
      else
        l10n.problemUnknownName(name, expected.name),
      if (known.isNotEmpty && _closeKinds.contains(expected))
        l10n.problemCloseNames(known.join(_listSeparator))
      else if (known.isNotEmpty)
        l10n.problemKnownNames(known.join(_listSeparator)),
    ].join(_space),
    InvalidChoice(:final value, :final choices, :final parameter) => _named(
      parameter,
      l10n.problemInvalidChoice(value, choices.join(_listSeparator)),
      l10n,
    ),
    OutOfRange(:final value, :final min, :final max, :final parameter) =>
      _named(
        parameter,
        l10n.problemOutOfRange(
          value.toString(),
          min.toString(),
          max.toString(),
        ),
        l10n,
      ),
    WrongType(:final expected, :final parameter) => _named(
      parameter,
      l10n.problemWrongType(expected.name),
      l10n,
    ),
    MissingValue(:final parameter) => l10n.problemMissingValue(parameter),
    CallsItself(:final chain) => l10n.problemCallsItself(
      chain.join(_chainSeparator),
    ),
    TooBig(:final structure, :final limit, :final max) => l10n.problemTooBig(
      structure,
      limit.name,
      max.toString(),
    ),
    NotBuilt(:final structure) => l10n.problemNotBuilt(structure),
    NameTaken(:final name, agentName: null) => l10n.problemNameTaken(name),
    NameTaken(:final name, :final agentName?) => l10n.problemNameTakenFor(
      name,
      agentName,
    ),
    InPattern(:final pattern, :final problem) => l10n.problemInPattern(
      pattern,
      problem.text(l10n),
    ),
  };
}

String _named(String? parameter, String text, AppLocalizations l10n) =>
    parameter == null ? text : l10n.problemOfParameter(parameter, text);

extension PatternProblemsText on Iterable<PatternProblem> {
  String? text(AppLocalizations l10n) =>
      isEmpty ? null : map((problem) => problem.text(l10n)).join(_lineBreak);
}
