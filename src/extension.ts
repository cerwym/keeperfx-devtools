import * as vscode from 'vscode';
import { RawImageEditorProvider } from './rawImageEditor';

export function activate(context: vscode.ExtensionContext) {
	console.log('KeeperFX Raw Image Viewer is now active');

	// Register the custom editor provider for .raw files
	const provider = new RawImageEditorProvider(context);
	const registration = vscode.window.registerCustomEditorProvider(
		'keeperfx.rawImageViewer',
		provider,
		{
			webviewOptions: {
				retainContextWhenHidden: true
			},
			supportsMultipleEditorsPerDocument: false
		}
	);

	context.subscriptions.push(registration);
}

// This method is called when your extension is deactivated
export function deactivate() {}
