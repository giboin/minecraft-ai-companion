import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:file_selector/file_selector.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';

typedef SchematicFilePicker = Future<SchematicFile?> Function();

Future<SchematicFile?> pickSchematicFile() async {
  final file = await openFile(
    acceptedTypeGroups: const [
      XTypeGroup(label: 'Schematic', extensions: ['schem', 'litematic']),
    ],
  );
  if (file == null) return null;

  return SchematicFile(
    fileName: file.name,
    bytes: (await file.readAsBytes()).toIList(),
  );
}
