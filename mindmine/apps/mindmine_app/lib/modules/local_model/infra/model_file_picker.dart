import 'package:file_selector/file_selector.dart';

typedef ModelFilePicker = Future<String?> Function();

Future<String?> pickModelFile() async {
  final file = await openFile(
    acceptedTypeGroups: const [
      XTypeGroup(label: 'GGUF', extensions: ['gguf']),
    ],
  );

  return file?.path;
}
