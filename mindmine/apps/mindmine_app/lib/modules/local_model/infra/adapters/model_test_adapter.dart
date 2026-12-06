import 'package:mindmine/modules/local_model/domain/models/model_test.dart';

const _completeResult = 'complete';
const _partialResult = 'partial';
const _formatReason = 'format';

ModelTest adaptModelTest(Object? json) {
  final answer = json is Map<String, dynamic>
      ? json
      : const <String, dynamic>{};
  final took = answer['took'];

  return ModelTest(
    result: switch (answer['result']) {
      _completeResult => .complete,
      _partialResult => .partial,
      _ => .failed,
    },
    failure: switch ((answer['result'], answer['reason'])) {
      (_completeResult || _partialResult, _) => null,
      (_, _formatReason) => .format,
      _ => .unreachable,
    },
    duration: took is int ? Duration(milliseconds: took) : null,
  );
}

const _failedTest = ModelTest(
  result: .failed,
  failure: .unreachable,
  duration: null,
);
const _appliedWithoutTest = ModelTest(
  result: .complete,
  failure: null,
  duration: null,
);

ModelTest adaptSetModelAnswer(Object? json) {
  final answer = json is Map<String, dynamic>
      ? json
      : const <String, dynamic>{};
  final test = answer['test'];

  return switch ((answer['success'], test)) {
    (_, Map<String, dynamic>()) => adaptModelTest(test),
    (true, _) => _appliedWithoutTest,
    _ => _failedTest,
  };
}
