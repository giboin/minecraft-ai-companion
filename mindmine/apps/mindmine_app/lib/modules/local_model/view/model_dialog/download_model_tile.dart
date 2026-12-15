import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/usecases/gigabytes_of.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/download_model_dialog.dart';
import 'package:mindmine/modules/local_model/view/recommended_chip.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _percentScale = 100;

class DownloadModelTile extends ConsumerWidget {
  const DownloadModelTile({
    required this.known,
    required this.file,
    required this.description,
    required this.onDownloaded,
    super.key,
  });

  final KnownModel known;
  final KnownModelFile file;
  final String? description;
  final ValueChanged<String> onDownloaded;

  Future<void> _download(BuildContext context, WidgetRef ref) async {
    final view = View.of(context);
    final textDirection = Directionality.of(context);
    final downloadedText = context.l10n.modelDownloaded(known.label);
    if (!await showDownloadModelDialog(context, known, file)) return;
    if (!context.mounted) return;
    final isDownloaded = await runDownloadModel(ref, file);
    if (!isDownloaded) return;
    unawaited(
      SemanticsService.sendAnnouncement(view, downloadedText, textDirection),
    );
    if (context.mounted) onDownloaded(file.modelName);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final isBusy = isModelFileBusy(
      ref.watch(downloadModelMutation),
      ref.watch(importModelMutation),
    );
    final progress = ref.watch(modelDownloadProgressProvider);
    final isDownloading = progress?.modelName == file.modelName;
    final fraction = isDownloading ? progress?.download.fraction : null;
    final hintStyle = theme.textStyles.hint(
      color: theme.colors.mutedForeground,
    );

    return ListTile(
      enabled: !isBusy,
      onTap: () => unawaited(_download(context, ref)),
      leading: const Icon(Icons.download),
      title: Wrap(
        spacing: theme.spacing.s2,
        crossAxisAlignment: .center,
        children: [
          Text(
            known.label,
            style: theme.textStyles.data(color: theme.colors.foreground),
          ),
          if (known.isRecommended) const RecommendedChip(),
        ],
      ),
      subtitle: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s1,
        children: [
          Text(
            [
              ?description,
              l10n.modelToDownload(gigabytesOf(file.bytes)),
            ].join(' '),
            style: hintStyle,
          ),
          if (isDownloading) ...[
            LinearProgressIndicator(
              value: fraction,
              semanticsLabel: l10n.modelDownloadLabel,
            ),
            ExcludeSemantics(
              child: Text(
                l10n.modelDownloadProgress(
                  ((fraction ?? 0) * _percentScale).floor(),
                ),
                style: hintStyle,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
