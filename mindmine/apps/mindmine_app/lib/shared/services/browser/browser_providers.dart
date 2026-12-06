import 'package:mindmine/shared/services/browser/browser_opener.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'browser_providers.g.dart';

@riverpod
BrowserOpener browserOpener(Ref _) => openInBrowser;
