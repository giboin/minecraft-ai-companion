import 'package:url_launcher/url_launcher.dart';

typedef BrowserOpener = Future<bool> Function(Uri uri);

Future<bool> openInBrowser(Uri uri) =>
    launchUrl(uri, mode: .externalApplication);
