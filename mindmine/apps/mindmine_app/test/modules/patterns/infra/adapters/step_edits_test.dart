import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';

void main() {
  test('says which fields of a step take a special input', () {
    final call = IMap<String, Object?>(const {'type': 'do'});
    const pattern = StepFieldShape(
      name: 'pattern',
      kind: .text,
      choices: IListConst([]),
      isNullable: false,
      isRequired: true,
    );

    expect(fieldUseOf(call, pattern), equals(StepFieldUse.calledPattern));
    expect(
      fieldUseOf(IMap(const {'type': 'goto'}), pattern),
      equals(StepFieldUse.value),
    );
  });

  test('counts the zones of a build step', () {
    expect(
      zoneCountOf(
        IMap(const {
          'boxes': [<String, Object?>{}, <String, Object?>{}],
        }),
      ),
      equals(2),
    );
    expect(zoneCountOf(const IMap.empty()), equals(0));
  });

  test('sets and removes the item the step asks to carry', () {
    final step = IMap<String, Object?>(const {'type': 'obtain'});
    final carried = withIfCarried(step, 'elytra');

    expect(ifCarriedOf(carried), equals('elytra'));
    expect(withIfCarried(carried, null), equals(step));
  });

  test(
    'gives an argument and starts the arguments again with a new pattern',
    () {
      final call = withArgument(
        IMap(const {'type': 'do', 'pattern': 'field'}),
        'crop',
        'wheat',
      );

      expect(argumentsOf(call), equals(IMap(const {'crop': 'wheat'})));
      expect(argumentsOf(withArgument(call, 'crop', null)), isEmpty);
      expect(argumentsOf(withCalledPattern(call, 'pen')), isEmpty);
      expect(calledPatternOf(withCalledPattern(call, 'pen')), equals('pen'));
    },
  );
}
