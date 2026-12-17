import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/problem_cause.dart';

class PatternProblem with EquatableMixin {
  const PatternProblem({
    required this.path,
    required this.message,
    this.cause = const UntypedCause(),
    this.values = const IMap.empty(),
  });

  final String path;
  final String message;
  final ProblemCause cause;
  final IMap<String, String> values;

  @override
  List<Object?> get props => [path, message, cause, values];
}
