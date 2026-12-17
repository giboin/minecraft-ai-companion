import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_links.dart';

final _document = IMap<String, Object?>(const {
  'params': {
    'crop': {
      'choices': ['wheat', 'carrots'],
    },
    'size': {'min': 1, 'max': 9},
    'water': {'default': true},
  },
});

const _cropField = StepFieldShape(
  name: 'crop',
  kind: .choice,
  choices: IListConst(['wheat', 'carrots', 'potatoes']),
  isNullable: false,
  isRequired: true,
);

void main() {
  test('reads the parameter that a value names', () {
    expect(parameterLinkOf(parameterLink('size')), equals('size'));
    expect(parameterLinkOf('wheat'), isNull);
    expect(parameterLinkOf(3), isNull);
  });

  test('links a field only to a parameter of a kind that fits', () {
    expect(fieldLinks(_document, _cropField), equals(['crop']));
    expect(
      fieldLinks(
        _document,
        const StepFieldShape(
          name: 'count',
          kind: .integer,
          choices: IListConst([]),
          isNullable: false,
          isRequired: true,
        ),
      ),
      equals(['size']),
    );
  });

  test('links an argument only to a parameter of the same kind', () {
    expect(
      argumentLinks(
        _document,
        const FlagParameter(name: 'irrigate', doc: '', defaultValue: null),
      ),
      equals(['water']),
    );
    expect(
      argumentLinks(
        _document,
        const ChoiceParameter(
          name: 'crop',
          doc: '',
          defaultValue: null,
          choices: IListConst(['wheat']),
        ),
      ),
      isEmpty,
    );
  });
}
