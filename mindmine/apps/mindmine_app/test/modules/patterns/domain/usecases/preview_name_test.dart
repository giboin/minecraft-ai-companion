import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/usecases/preview_name.dart';

void main() {
  final args = IMap(const {'wood': 'birch', 'colour': 'red'});

  test('fills a whole parameter reference', () {
    expect(previewName('=wood', args), equals('birch'));
  });

  test('keeps a reference to an unknown parameter as written', () {
    expect(previewName('=stone', args), equals('=stone'));
    expect(previewName('=', args), equals('='));
  });

  test('fills each name in braces', () {
    expect(previewName('{wood}_planks', args), equals('birch_planks'));
    expect(previewName('{colour}_{wood}', args), equals('red_birch'));
  });

  test('keeps a name in braces that has no value', () {
    expect(previewName('{stone}_bricks', args), equals('{stone}_bricks'));
    expect(
      previewName('{wood}_planks', const IMap.empty()),
      equals('{wood}_planks'),
    );
  });

  test('keeps braces that do not hold a parameter name', () {
    expect(previewName('{Wood}_planks', args), equals('{Wood}_planks'));
    expect(previewName('{}_planks', args), equals('{}_planks'));
  });

  test('keeps a plain block and an empty name', () {
    expect(previewName('oak_fence', args), equals('oak_fence'));
    expect(previewName('', args), isEmpty);
  });
}
