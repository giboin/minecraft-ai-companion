import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/parameter_kind.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';

final _crop = IMap<String, Object?>(const {
  'doc': 'The crop',
  'choices': ['wheat', 'carrots'],
  'default': 'carrots',
});

void main() {
  test('reads the kind of a parameter from its keys', () {
    expect(parameterKindOf(_crop), equals(ParameterKind.choice));
    expect(
      parameterKindOf(IMap(const {'min': 1, 'max': 9})),
      equals(ParameterKind.number),
    );
    expect(
      parameterKindOf(IMap(const {'default': true})),
      equals(ParameterKind.flag),
    );
  });

  test('changes the kind of a parameter and keeps its description', () {
    expect(
      withParameterKind(_crop, .flag),
      equals(IMap<String, Object?>(const {'default': true, 'doc': 'The crop'})),
    );
    expect(withParameterKind(_crop, .choice), equals(_crop));
  });

  test('adds a choice once and never an empty one', () {
    final added = withChoiceAdded(_crop, ' beetroots ');

    expect(added['choices'], equals(['wheat', 'carrots', 'beetroots']));
    expect(withChoiceAdded(added, 'wheat'), equals(added));
    expect(withChoiceAdded(added, ' '), equals(added));
  });

  test('removes the default with the choice that it names', () {
    final removed = withChoiceRemoved(_crop, 'carrots');

    expect(removed['choices'], equals(['wheat']));
    expect(removed.containsKey('default'), isFalse);
    expect(withChoiceRemoved(_crop, 'wheat')['default'], equals('carrots'));
  });

  test('writes the example values and removes the key when it is empty', () {
    final document = withExampleArguments(
      const IMap.empty(),
      IMap(const {'crop': 'wheat'}),
    );

    expect(exampleArgumentsOf(document), equals(IMap(const {'crop': 'wheat'})));
    expect(withExampleArguments(document, const IMap.empty()), isEmpty);
  });

  test('types a value that the player writes', () {
    expect(typedValue(.number, ' 12 '), equals(12));
    expect(typedValue(.number, '=width'), equals('=width'));
    expect(typedValue(.flag, 'false'), isFalse);
    expect(typedArgument(.choice, '  '), isNull);
    expect(valueText(null), isEmpty);
    expect(valueText(3), equals('3'));
  });

  test('gives the first value of a parameter, its default first', () {
    expect(firstValueOf(_crop), equals('carrots'));
    expect(firstValueOf(_crop.remove('default')), equals('wheat'));
    expect(firstValueOf(IMap(const {'min': 4, 'max': 9})), equals(4));
  });
}
