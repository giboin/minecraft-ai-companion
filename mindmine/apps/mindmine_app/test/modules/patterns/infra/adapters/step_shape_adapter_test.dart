import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_shape_adapter.dart';

Map<String, Object?> _schemaOf(List<Object> steps) => {
  'schema': {'steps': steps},
};

StepFieldShape _field(
  String name,
  StepFieldKind kind, {
  List<String> choices = const [],
  bool isNullable = false,
  bool isRequired = false,
}) => StepFieldShape(
  name: name,
  kind: kind,
  choices: choices.lock,
  isNullable: isNullable,
  isRequired: isRequired,
);

void main() {
  test('reads the kind of each field from its type', () {
    expect(
      adaptStepShapes(
        _schemaOf([
          {
            'properties': {
              'type': {'const': 'obtain'},
              'item': {'type': 'string'},
              'count': {'type': 'integer'},
              'radius': {'type': 'number'},
              'optional': {'type': 'boolean'},
              'at': {'type': 'array'},
              'near': <String, Object?>{},
            },
            'required': ['type', 'item'],
          },
        ]),
      ),
      equals([
        StepShape(
          type: 'obtain',
          fields: [
            _field('item', .text, isRequired: true),
            _field('count', .integer),
            _field('radius', .number),
            _field('optional', .flag),
            _field('at', .other),
            _field('near', .other),
          ].lock,
        ),
      ]),
    );
  });

  test('reads the choices and the null of a field with variants', () {
    expect(
      adaptStepShapes(
        _schemaOf([
          {
            'properties': {
              'type': {'const': 'herd'},
              'animal': {
                'anyOf': [
                  {'const': 'cow'},
                  {'const': 'sheep'},
                  {'type': 'null'},
                ],
              },
              'count': {
                'anyOf': [
                  {'type': 'integer'},
                  {'type': 'null'},
                ],
              },
              'target': {
                'anyOf': [
                  {'type': 'integer'},
                  {'type': 'string'},
                ],
              },
            },
            'required': ['animal', 4],
          },
        ]),
      ).firstOrNull?.fields,
      equals([
        _field(
          'animal',
          .choice,
          choices: ['cow', 'sheep'],
          isNullable: true,
          isRequired: true,
        ),
        _field('count', .integer, isNullable: true),
        _field('target', .other),
      ]),
    );
  });

  test('leaves out the type and the whole trees of a step', () {
    expect(
      adaptStepShapes(
        _schemaOf([
          {
            'properties': {
              'type': {'const': 'obtain'},
              'trees': {'type': 'integer'},
            },
          },
        ]),
      ).firstOrNull?.fields,
      isEmpty,
    );
  });

  test('leaves out a step without a constant type', () {
    expect(
      adaptStepShapes(
        _schemaOf([
          {
            'properties': {
              'type': {'type': 'string'},
            },
          },
          {
            'properties': {
              'type': {'const': 4},
            },
          },
          <String, Object?>{},
          'obtain',
        ]),
      ),
      isEmpty,
    );
  });

  test('reads no shape from an answer without steps', () {
    expect(adaptStepShapes(null), isEmpty);
    expect(adaptStepShapes(const {'schema': <String, Object?>{}}), isEmpty);
    expect(adaptStepShapes(const {'steps': <Object?>[]}), isEmpty);
  });
}
