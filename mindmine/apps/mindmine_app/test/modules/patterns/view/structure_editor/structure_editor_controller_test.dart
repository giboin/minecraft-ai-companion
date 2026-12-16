import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';

void _keep(Object _) {}

void main() {
  test('a parameter under the pointer is kept until another one comes', () {
    final controller = StructureEditorController(onEdited: _keep);
    addTearDown(controller.dispose);
    var notified = 0;
    void count() => notified++;
    controller
      ..addListener(count)
      ..hoverParameter('width');
    controller.hoverParameter('width');

    expect(controller.hoveredParameter, equals('width'));
    expect(notified, equals(1));

    controller.leaveParameter('length');
    expect(controller.hoveredParameter, equals('width'));

    controller.leaveParameter('width');
    expect(controller.hoveredParameter, isNull);
    expect(notified, equals(2));
  });
}
