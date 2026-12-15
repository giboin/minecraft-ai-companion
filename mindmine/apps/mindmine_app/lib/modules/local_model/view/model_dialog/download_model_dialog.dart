import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/usecases/gigabytes_of.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

Future<bool> showDownloadModelDialog(
  BuildContext context,
  KnownModel known,
  KnownModelFile file,
) async {
  final isConfirmed = await showDialog<bool>(
    context: context,
    builder: (_) => DownloadModelDialog(known: known, file: file),
  );

  return isConfirmed ?? false;
}

class DownloadModelDialog extends StatelessWidget {
  const DownloadModelDialog({
    required this.known,
    required this.file,
    super.key,
  });

  final KnownModel known;
  final KnownModelFile file;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final memory = known.memoryGigabytes;

    return DialogBlur(
      child: AlertDialog(
        title: Text(l10n.modelDownloadTitle(known.label)),
        content: Text(
          [
            l10n.modelDownloadMessage(gigabytesOf(file.bytes)),
            if (memory != null) l10n.modelMemory(memory),
          ].join(' '),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(l10n.cancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(l10n.modelDownloadConfirm),
          ),
        ],
      ),
    );
  }
}
