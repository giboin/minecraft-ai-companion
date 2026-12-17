import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_summary.dart';

void main() {
  test('sums a step up with its first values', () {
    expect(
      stepSummary(
        IMap(const {
          'type': 'obtain',
          'item': 'oak_log',
          'count': 12,
          'optional': true,
          'if_carried': 'axe',
        }),
      ),
      equals('oak_log · 12'),
    );
  });
}
