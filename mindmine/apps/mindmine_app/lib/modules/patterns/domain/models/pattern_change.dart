import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';

sealed class PatternChange with EquatableMixin {
  const PatternChange();
}

class PatternChangeDone extends PatternChange {
  const PatternChangeDone({required this.restartedAgentNames});

  final IList<String> restartedAgentNames;

  @override
  List<Object?> get props => [restartedAgentNames];
}

class PatternChangeRefused extends PatternChange {
  const PatternChangeRefused({required this.error, required this.problems});

  final String? error;
  final IList<PatternProblem> problems;

  @override
  List<Object?> get props => [error, problems];
}
