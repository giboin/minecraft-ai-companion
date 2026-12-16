import 'package:equatable/equatable.dart';

class PatternProblem with EquatableMixin {
  const PatternProblem({required this.path, required this.message});

  final String path;
  final String message;

  @override
  List<Object?> get props => [path, message];
}
