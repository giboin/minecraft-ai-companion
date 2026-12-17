import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';

enum NameKind {
  block,
  item,
  gameName,
  brick,
  pattern,
  structure,
  mark,
  parameter,
  stepType,
  legendKey,
  bot,
}

enum ValueKind { flag, number, choice }

enum SizeLimit { cells, reach }

sealed class ProblemCause with EquatableMixin {
  const ProblemCause();
}

final class UntypedCause extends ProblemCause {
  const UntypedCause();

  @override
  List<Object?> get props => [];
}

final class UnknownName extends ProblemCause {
  const UnknownName({
    required this.name,
    required this.expected,
    required this.known,
    this.actual,
  });

  final String name;
  final NameKind expected;
  final NameKind? actual;
  final IList<String> known;

  @override
  List<Object?> get props => [name, expected, actual, known];
}

final class InvalidChoice extends ProblemCause {
  const InvalidChoice({
    required this.value,
    required this.choices,
    this.parameter,
  });

  final String value;
  final IList<String> choices;
  final String? parameter;

  @override
  List<Object?> get props => [value, choices, parameter];
}

final class OutOfRange extends ProblemCause {
  const OutOfRange({
    required this.value,
    required this.min,
    required this.max,
    this.parameter,
  });

  final num value;
  final num min;
  final num max;
  final String? parameter;

  @override
  List<Object?> get props => [value, min, max, parameter];
}

final class WrongType extends ProblemCause {
  const WrongType({required this.expected, this.parameter});

  final ValueKind expected;
  final String? parameter;

  @override
  List<Object?> get props => [expected, parameter];
}

final class MissingValue extends ProblemCause {
  const MissingValue({required this.parameter});

  final String parameter;

  @override
  List<Object?> get props => [parameter];
}

final class CallsItself extends ProblemCause {
  const CallsItself({required this.chain});

  final IList<String> chain;

  @override
  List<Object?> get props => [chain];
}

final class TooBig extends ProblemCause {
  const TooBig({
    required this.structure,
    required this.limit,
    required this.max,
  });

  final String structure;
  final SizeLimit limit;
  final int max;

  @override
  List<Object?> get props => [structure, limit, max];
}

final class NotBuilt extends ProblemCause {
  const NotBuilt({required this.structure});

  final String structure;

  @override
  List<Object?> get props => [structure];
}

final class NameTaken extends ProblemCause {
  const NameTaken({required this.name, required this.agentName});

  final String name;
  final String? agentName;

  @override
  List<Object?> get props => [name, agentName];
}

final class InPattern extends ProblemCause {
  const InPattern({required this.pattern, required this.problem});

  final String pattern;
  final PatternProblem problem;

  @override
  List<Object?> get props => [pattern, problem];
}
