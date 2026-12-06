import 'package:equatable/equatable.dart';

enum ModelTestResult { complete, partial, failed }

enum ModelTestFailure { unreachable, format }

class ModelTest with EquatableMixin {
  const ModelTest({
    required this.result,
    required this.failure,
    required this.duration,
  });

  final ModelTestResult result;
  final ModelTestFailure? failure;
  final Duration? duration;

  @override
  List<Object?> get props => [result, failure, duration];
}
