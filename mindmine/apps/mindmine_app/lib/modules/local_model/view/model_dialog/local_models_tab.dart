import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/usecases/gigabytes_of.dart';
import 'package:mindmine/modules/local_model/domain/usecases/installed_model_of.dart';
import 'package:mindmine/modules/local_model/domain/usecases/known_model_of.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/download_model_tile.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/import_model_button.dart';
import 'package:mindmine/modules/local_model/view/recommended_chip.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _selectedRowAlpha = 0.14;

class LocalModelsTab extends ConsumerWidget {
  const LocalModelsTab({
    required this.selectedName,
    required this.onSelected,
    super.key,
  });

  final String? selectedName;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final models = ref.watch(localModelsProvider).value ?? const IList.empty();
    final sources = ref.watch(modelSourcesProvider).value;
    final knownModels = sources?.knownModels ?? const IList.empty();
    final guideUri = sources?.guideUri;
    final otherModels = models.where(
      (model) => knownModelOf(knownModels, model.name) == null,
    );
    final hasDownloadFailed = ref.watch(downloadModelMutation) is MutationError;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(
          l10n.modelLocalHint,
          style: theme.textStyles.hint(color: theme.colors.mutedForeground),
        ),
        DecoratedBox(
          decoration: theme.surfaces.glassControl(isEnabled: true),
          child: Material(
            type: .transparency,
            shape: const RoundedRectangleBorder(
              borderRadius: .all(.circular(ThemeSurfaces.controlRadius)),
            ),
            clipBehavior: .antiAlias,
            child: RadioGroup<String>(
              groupValue: selectedName,
              onChanged: (name) {
                if (name != null) onSelected(name);
              },
              child: Column(
                children: ListTile.divideTiles(
                  context: context,
                  tiles: [
                    for (final known in knownModels)
                      ?switch ((installedModelOf(models, known), known.file)) {
                        (final model?, _) => _LocalModelTile(
                          model: model,
                          known: known,
                          isSelected: model.name == selectedName,
                        ),
                        (null, final file?) => DownloadModelTile(
                          known: known,
                          file: file,
                          description: _descriptionOf(l10n, known),
                          onDownloaded: onSelected,
                        ),
                        (null, null) => null,
                      },
                    for (final model in otherModels)
                      _LocalModelTile(
                        model: model,
                        known: null,
                        isSelected: model.name == selectedName,
                      ),
                  ],
                ).toList(),
              ),
            ),
          ),
        ),
        if (hasDownloadFailed)
          Semantics(
            liveRegion: true,
            child: Text(
              l10n.modelDownloadFailed,
              style: theme.textStyles.hint(color: theme.colors.destructive),
            ),
          ),
        Wrap(
          alignment: .spaceBetween,
          crossAxisAlignment: .center,
          children: [
            const ImportModelButton(),
            if (guideUri != null)
              TextButton.icon(
                onPressed: () => unawaited(runOpenModelGuide(ref, guideUri)),
                icon: const Icon(Icons.open_in_new),
                iconAlignment: .end,
                label: Text(l10n.modelGuide),
              ),
          ],
        ),
      ],
    );
  }
}

class _LocalModelTile extends StatelessWidget {
  const _LocalModelTile({
    required this.model,
    required this.known,
    required this.isSelected,
  });

  final LocalModel model;
  final KnownModel? known;
  final bool isSelected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final bytes = model.bytes;
    final description = _descriptionOf(l10n, known);
    final secondaryColor = isSelected
        ? theme.colors.foreground
        : theme.colors.mutedForeground;

    return RadioListTile<String>(
      value: model.name,
      selected: isSelected,
      selectedTileColor: theme.colors.primary.withValues(
        alpha: _selectedRowAlpha,
      ),
      title: Wrap(
        spacing: theme.spacing.s2,
        crossAxisAlignment: .center,
        children: [
          Text(
            known?.label ?? model.name,
            style: theme.textStyles.data(color: theme.colors.foreground),
          ),
          if (known?.isRecommended ?? false) const RecommendedChip(),
        ],
      ),
      subtitle: description == null
          ? null
          : Text(
              description,
              style: theme.textStyles.hint(color: secondaryColor),
            ),
      secondary: bytes == null
          ? null
          : Text(
              l10n.modelFileSize(gigabytesOf(bytes)),
              style: theme.textStyles.hint(color: secondaryColor),
            ),
    );
  }
}

String? _descriptionOf(AppLocalizations l10n, KnownModel? known) {
  if (known == null) return null;
  final memory = known.memoryGigabytes;

  final parts = [
    ?switch ((known.isRecommended, known.isSmarter, known.isSlower)) {
      (true, _, _) => l10n.modelMadeForApp,
      (_, true, true) => l10n.modelSmarterSlower,
      (_, true, false) => l10n.modelSmarter,
      _ => null,
    },
    if (memory != null) l10n.modelMemory(memory),
  ];

  return parts.isEmpty ? null : parts.join(' ');
}
