import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

final _pen = IMap<String, Object?>(const {
  'name': 'pen',
  'doc': 'A pen.',
  'params': {
    'width': {'default': 5, 'min': 3, 'max': 15},
    'wood': {
      'default': 'oak',
      'choices': ['oak', 'birch', 4],
    },
    'broken': 'width',
  },
  'steps': [
    {'type': 'structure', 'name': 'pen'},
    'herd',
    {'type': 'herd', 'animal': 'cow', 'optional': true},
  ],
});

StepFieldShape _field(
  StepFieldKind kind, {
  String name = 'value',
  bool isNullable = false,
  bool isRequired = true,
  List<String> choices = const [],
}) => StepFieldShape(
  name: name,
  kind: kind,
  choices: choices.lock,
  isNullable: isNullable,
  isRequired: isRequired,
);

void main() {
  group('the text of a document', () {
    test('reads back the document it writes', () {
      expect(parseDocument(documentText(_pen))?.unlock, equals(_pen.unlock));
    });

    test('writes the JSON with an indent of two spaces', () {
      expect(
        documentText(IMap(const {'name': 'pen'})),
        equals('{\n  "name": "pen"\n}'),
      );
    });

    test('reads nothing from a text that is not a JSON object', () {
      expect(parseDocument(''), isNull);
      expect(parseDocument('{"name": '), isNull);
      expect(parseDocument('["pen"]'), isNull);
      expect(parseDocument('null'), isNull);
    });
  });

  group('the texts of a document', () {
    test('textOf reads a text, and an empty text for anything else', () {
      expect(textOf(_pen, docKey), equals('A pen.'));
      expect(textOf(_pen, 'params'), isEmpty);
      expect(textOf(_pen, exampleKey), isEmpty);
    });

    test('withText writes the text, an empty one too', () {
      expect(withText(_pen, docKey, '')[docKey], isEmpty);
      expect(
        withText(_pen, exampleKey, 'build a pen')[exampleKey],
        equals('build a pen'),
      );
    });

    test('withText removes an empty example', () {
      final document = withText(_pen, exampleKey, 'build a pen');

      expect(
        withText(document, exampleKey, '').containsKey(exampleKey),
        isFalse,
      );
    });
  });

  group('the steps', () {
    test('stepsOf leaves out a step that is not an object', () {
      expect(
        stepsOf(_pen).map((step) => step[stepTypeKey]),
        equals(['structure', 'herd']),
      );
    });

    test('stepsOf reads no step when the list is missing or wrong', () {
      expect(stepsOf(const IMap.empty()), isEmpty);
      expect(stepsOf(IMap(const {'steps': 'herd'})), isEmpty);
    });

    test('withSteps writes the steps back', () {
      final steps = stepsOf(_pen).removeAt(0);

      expect(stepsOf(withSteps(_pen, steps)), equals(steps));
      expect(withSteps(_pen, const IList.empty())['steps'], isEmpty);
    });

    test('newStep gives an empty value to each required field only', () {
      final step = newStep(
        StepShape(
          type: 'obtain',
          fields: [
            _field(.text, name: 'item'),
            _field(.integer, name: 'count'),
            _field(.number, name: 'radius'),
            _field(.flag, name: 'quick'),
            _field(.choice, name: 'tool', choices: ['axe', 'pickaxe']),
            _field(.choice, name: 'mode'),
            _field(.other, name: 'at'),
            _field(.text, name: 'near', isNullable: true),
            _field(.text, name: 'note', isRequired: false),
          ].lock,
        ),
      );

      expect(
        step,
        equals(
          IMap(const {
            'type': 'obtain',
            'item': '',
            'count': 1,
            'radius': 1,
            'quick': false,
            'tool': 'axe',
            'mode': null,
            'at': null,
            'near': null,
          }),
        ),
      );
    });

    test('fieldText writes a value as text, and nothing as an empty text', () {
      final step = IMap<String, Object?>(const {
        'item': 'stone',
        'count': 4,
        'near': null,
      });

      expect(fieldText(step, 'item'), equals('stone'));
      expect(fieldText(step, 'count'), equals('4'));
      expect(fieldText(step, 'near'), isEmpty);
      expect(fieldText(step, 'missing'), isEmpty);
    });

    test('isOptionalStep and withOptional read and write the mark', () {
      final step = IMap<String, Object?>(const {'type': 'herd'});

      expect(isOptionalStep(step), isFalse);
      expect(isOptionalStep(withOptional(step, isOptional: true)), isTrue);
      expect(
        withOptional(withOptional(step, isOptional: true), isOptional: false),
        equals(step),
      );
      expect(isOptionalStep(IMap(const {stepOptionalKey: 'true'})), isFalse);
    });
  });

  group('withFieldText', () {
    final step = IMap<String, Object?>(const {'type': 'obtain'});

    Object? valueOf(StepFieldShape field, String text) =>
        withFieldText(step, field, text)[field.name];

    test('writes a number of a number field', () {
      expect(valueOf(_field(.integer), ' 12 '), equals(12));
      expect(valueOf(_field(.integer), '-3'), equals(-3));
      expect(valueOf(_field(.number), '1.5'), equals(1.5));
    });

    test('keeps the text of a number field that is not a number', () {
      expect(valueOf(_field(.integer), '1.5'), equals('1.5'));
      expect(valueOf(_field(.number), 'many'), equals('many'));
    });

    test('keeps a parameter reference in any field', () {
      expect(valueOf(_field(.integer), '=width'), equals('=width'));
      expect(valueOf(_field(.flag), '=gate'), equals('=gate'));
    });

    test('writes true for a flag only from the text true', () {
      expect(valueOf(_field(.flag), 'true'), isTrue);
      expect(valueOf(_field(.flag), 'True'), isFalse);
      expect(valueOf(_field(.flag), 'yes'), isFalse);
    });

    test('writes the trimmed text of a text, a choice or another field', () {
      expect(valueOf(_field(.text), ' oak_log '), equals('oak_log'));
      expect(valueOf(_field(.choice), 'axe'), equals('axe'));
      expect(valueOf(_field(.other), '[1, 2]'), equals('[1, 2]'));
    });

    test('writes nothing for an empty text of a field that can be null', () {
      final written = withFieldText(
        step,
        _field(.integer, isNullable: true),
        '  ',
      );

      expect(written.containsKey('value'), isTrue);
      expect(written['value'], isNull);
    });

    test('writes the empty value for an empty text of another field', () {
      expect(valueOf(_field(.text), ''), isEmpty);
      expect(valueOf(_field(.integer), ''), equals(1));
      expect(valueOf(_field(.flag), ' '), isFalse);
      expect(
        valueOf(_field(.choice, choices: ['cow', 'pig']), ''),
        equals('cow'),
      );
    });
  });

  group('the parameters', () {
    test('parametersOf leaves out a parameter that is not an object', () {
      expect(parametersOf(_pen).keys, equals(['width', 'wood']));
    });

    test(
      'parametersOf reads no parameter when the map is missing or wrong',
      () {
        expect(parametersOf(const IMap.empty()), isEmpty);
        expect(parametersOf(IMap(const {'params': 'width'})), isEmpty);
      },
    );

    test('withParameters writes the parameters back', () {
      final parameters = parametersOf(_pen).remove('wood');

      expect(
        parametersOf(withParameters(_pen, parameters)),
        equals(parameters),
      );
    });

    test('withParameters removes the key with no parameter', () {
      expect(
        withParameters(_pen, const IMap.empty()).containsKey('params'),
        isFalse,
      );
    });

    test('parameterKeys gives the keys of each kind of parameter', () {
      final parameters = parametersOf(_pen);

      expect(
        parameterKeys(parameters.get('width') ?? const IMap.empty()),
        equals([defaultKey, minimumKey, maximumKey]),
      );
      expect(
        parameterKeys(parameters.get('wood') ?? const IMap.empty()),
        equals([defaultKey, choicesKey]),
      );
      expect(parameterKeys(const IMap.empty()), equals([defaultKey]));
    });

    test('parameterText writes a value, and the choices with commas', () {
      final wood = parametersOf(_pen).get('wood') ?? const IMap.empty();

      expect(parameterText(wood, choicesKey), equals('oak, birch, 4'));
      expect(parameterText(wood, defaultKey), equals('oak'));
      expect(parameterText(IMap(const {'max': 15}), maximumKey), equals('15'));
      expect(parameterText(wood, docKey), isEmpty);
    });

    test('choiceParameters gives the references of the choice parameters', () {
      expect(
        choiceParameters(_pen),
        equals([
          const ParameterNameOption(name: '=wood', choices: 'oak, birch, 4'),
        ]),
      );
      expect(choiceParameters(const IMap.empty()), isEmpty);
    });

    test('parameterChoices keeps the choices that are texts', () {
      expect(
        parameterChoices(parametersOf(_pen).get('wood') ?? const IMap.empty()),
        equals(['oak', 'birch']),
      );
      expect(parameterChoices(IMap(const {'choices': 'oak'})), isEmpty);
      expect(parameterChoices(const IMap.empty()), isEmpty);
    });
  });

  group('withParameterText', () {
    final parameter = IMap<String, Object?>(const {'default': 5, 'min': 3});

    test('writes the doc as it is typed', () {
      expect(
        withParameterText(parameter, docKey, ' 12 ')[docKey],
        equals(' 12 '),
      );
    });

    test('writes the choices split on the commas, without empty ones', () {
      expect(
        withParameterText(parameter, choicesKey, ' oak, ,birch ,')[choicesKey],
        equals(['oak', 'birch']),
      );
      expect(withParameterText(parameter, choicesKey, '')[choicesKey], isEmpty);
    });

    test('writes a number, a flag or a trimmed text', () {
      expect(
        withParameterText(parameter, maximumKey, ' 15 ')[maximumKey],
        equals(15),
      );
      expect(
        withParameterText(parameter, defaultKey, '-2')[defaultKey],
        equals(-2),
      );
      expect(
        withParameterText(parameter, defaultKey, ' false ')[defaultKey],
        isFalse,
      );
      expect(
        withParameterText(parameter, defaultKey, ' oak ')[defaultKey],
        equals('oak'),
      );
      expect(
        withParameterText(parameter, defaultKey, '2.5')[defaultKey],
        equals('2.5'),
      );
    });

    test('removes the key of an empty text', () {
      expect(
        withParameterText(parameter, minimumKey, '  ').containsKey(minimumKey),
        isFalse,
      );
    });
  });
}
