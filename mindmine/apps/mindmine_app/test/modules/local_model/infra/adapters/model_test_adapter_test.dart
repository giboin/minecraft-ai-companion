import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/model_test.dart';
import 'package:mindmine/modules/local_model/infra/adapters/model_test_adapter.dart';

void main() {
  group('adaptModelTest', () {
    test('reads a complete, a partial and a failed test', () {
      expect(
        adaptModelTest({'result': 'complete', 'reason': null, 'took': 1200}),
        equals(
          const ModelTest(
            result: .complete,
            failure: null,
            duration: Duration(milliseconds: 1200),
          ),
        ),
      );
      expect(
        adaptModelTest({'result': 'partial', 'reason': 'no_logprobs'}).result,
        equals(ModelTestResult.partial),
      );
      expect(
        adaptModelTest({'result': 'failed', 'reason': 'format'}).failure,
        equals(ModelTestFailure.format),
      );
    });

    test('reads no answer as an unreachable model', () {
      expect(
        adaptModelTest(null),
        equals(
          const ModelTest(
            result: .failed,
            failure: .unreachable,
            duration: null,
          ),
        ),
      );
    });
  });

  group('adaptSetModelAnswer', () {
    test('reads the test of the bot, or a success without a test', () {
      expect(
        adaptSetModelAnswer({
          'success': false,
          'test': {'result': 'failed', 'reason': 'format'},
        }).failure,
        equals(ModelTestFailure.format),
      );
      expect(
        adaptSetModelAnswer({'success': true}).result,
        equals(ModelTestResult.complete),
      );
      expect(adaptSetModelAnswer(null).result, equals(ModelTestResult.failed));
    });
  });
}
