import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';

void main() {
  group('ModelDownload.fraction', () {
    test('gives the part of the bytes that the app received', () {
      const download = ModelDownload(receivedBytes: 1, totalBytes: 4);

      expect(download.fraction, equals(0.25));
    });

    test('gives nothing when the total is unknown', () {
      const download = ModelDownload(receivedBytes: 1, totalBytes: 0);

      expect(download.fraction, isNull);
    });
  });
}
