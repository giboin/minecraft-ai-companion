import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/vital_icon_fill.dart';
import 'package:mindmine/modules/agents/domain/usecases/vital_icon_fills.dart';

void main() {
  group('vitalIconFills', () {
    test('gives one icon for two points', () {
      expect(
        vitalIconFills(value: 4, maximum: 6),
        equals([VitalIconFill.full, VitalIconFill.full, VitalIconFill.empty]),
      );
    });

    test('gives a half icon for an odd value', () {
      expect(
        vitalIconFills(value: 3, maximum: 6),
        equals([VitalIconFill.full, VitalIconFill.half, VitalIconFill.empty]),
      );
    });

    test('keeps the value between zero and the maximum', () {
      expect(
        vitalIconFills(value: 9, maximum: 4),
        equals([VitalIconFill.full, VitalIconFill.full]),
      );
      expect(
        vitalIconFills(value: -2, maximum: 2),
        equals([VitalIconFill.empty]),
      );
    });

    test('gives empty icons when the value is not known', () {
      expect(
        vitalIconFills(value: null, maximum: 4),
        equals([VitalIconFill.empty, VitalIconFill.empty]),
      );
    });

    test('gives no icon when the maximum is not known', () {
      expect(vitalIconFills(value: 4, maximum: null), isEmpty);
    });
  });
}
