import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/image_pixels.dart';

ByteData _pixels(List<int> rgba) =>
    ByteData.sublistView(Uint8List.fromList(rgba));

void main() {
  group('meanColor', () {
    test('gives the mean of the pixels that are seen', () {
      expect(
        meanColor(_pixels([200, 0, 10, 255, 100, 50, 21, 128]))?.toARGB32(),
        equals(0xFF96190F),
      );
    });

    test('leaves out the pixels under half seen', () {
      expect(
        meanColor(_pixels([10, 20, 30, 255, 250, 250, 250, 127]))?.toARGB32(),
        equals(0xFF0A141E),
      );
    });

    test('gives an opaque colour for half seen pixels', () {
      expect(meanColor(_pixels([1, 2, 3, 128]))?.a, equals(1));
    });

    test('gives nothing when no pixel is seen', () {
      expect(meanColor(_pixels([10, 20, 30, 0, 10, 20, 30, 127])), isNull);
      expect(meanColor(_pixels([])), isNull);
    });

    test('leaves out the bytes of a pixel that is not whole', () {
      expect(
        meanColor(_pixels([10, 20, 30, 255, 250, 250]))?.toARGB32(),
        equals(0xFF0A141E),
      );
    });
  });
}
