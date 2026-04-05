# Requirements Document

## Introduction

A Google Chrome extension that allows users to take screenshots of web pages in two ways: a snapshot of the visible area (viewport) or a snapshot of the entire page (full page). Activation is done via a keyboard shortcut or by clicking the extension icon. The result can be saved to the clipboard or to a user-selected folder on disk.

## Glossary

- **Extension**: the Google Chrome extension implementing screenshot functionality
- **Popup**: the extension's popup UI that opens when the icon is clicked
- **Viewport_Screenshot**: a snapshot of only the visible portion of the page in the current browser window
- **Fullpage_Screenshot**: a snapshot of the entire page, including content outside the visible area
- **Clipboard**: the operating system clipboard
- **Download_Folder**: a folder on disk selected by the user for saving screenshots
- **Capture_Mode**: the capture mode — viewport or full page
- **Save_Mode**: the save method — clipboard or folder
- **Settings_Page**: the extension settings page
- **Content_Script**: a script executed in the context of the web page
- **Background_Service_Worker**: the extension's background service worker

---

## Requirements

### Requirement 1: Activation via Keyboard Shortcut

**User Story:** As a user, I want to activate the screenshot via a keyboard shortcut so I can quickly take a snapshot without interrupting my workflow.

#### Acceptance Criteria

1. THE Extension SHALL register the keyboard shortcut Ctrl+Shift+S (Windows/Linux) and Command+Shift+S (macOS) to activate screenshot mode
2. WHEN the user presses the registered shortcut, THE Extension SHALL open the Popup with Capture_Mode and Save_Mode selection
3. IF the keyboard shortcut is already taken by another extension, THEN THE Extension SHALL allow the user to reassign the shortcut via chrome://extensions/shortcuts

---

### Requirement 2: Activation via Extension Icon

**User Story:** As a user, I want to activate the screenshot by clicking the extension icon in the toolbar so I have convenient visual access to the functionality.

#### Acceptance Criteria

1. THE Extension SHALL display an icon in the browser toolbar
2. WHEN the user clicks the extension icon, THE Extension SHALL open the Popup with Capture_Mode and Save_Mode selection
3. THE Popup SHALL appear within no more than 300ms after clicking the icon

---

### Requirement 3: Capture Mode Selection

**User Story:** As a user, I want to choose between a snapshot of the visible area and a snapshot of the entire page so I can get the result I need depending on the task.

#### Acceptance Criteria

1. THE Popup SHALL display two Capture_Mode options: Viewport_Screenshot and Fullpage_Screenshot
2. WHEN the user selects Viewport_Screenshot, THE Extension SHALL capture only the visible area of the current tab
3. WHEN the user selects Fullpage_Screenshot, THE Extension SHALL capture the entire page, including content beyond the visible area
4. WHILE a Fullpage_Screenshot is being taken, THE Content_Script SHALL scroll the page in sections, capture each section, and stitch them into a single image
5. IF the page has fixed elements (position: fixed), THEN THE Content_Script SHALL account for them during stitching to avoid duplication

---

### Requirement 4: Save Mode Selection

**User Story:** As a user, I want to choose between saving to the clipboard and saving to a folder so I can flexibly use the captured screenshot.

#### Acceptance Criteria

1. THE Popup SHALL display two Save_Mode options: Clipboard and Download_Folder
2. WHEN the user selects Clipboard, THE Extension SHALL write the screenshot image to the system clipboard in PNG format
3. WHEN the user selects Download_Folder, THE Extension SHALL save the image to the Download_Folder in PNG format with a filename in the format `screenshot-YYYY-MM-DD-HH-mm-ss.png`
4. IF writing to Clipboard completes successfully, THEN THE Extension SHALL display a confirmation message in the Popup for 2 seconds
5. IF saving to Download_Folder completes successfully, THEN THE Extension SHALL display a confirmation with the saved filename in the Popup for 2 seconds
6. IF an error occurs during saving, THEN THE Extension SHALL display an error message with the reason in the Popup

---

### Requirement 5: Save Folder Configuration

**User Story:** As a user, I want to select a folder for saving screenshots in the settings so that files are saved in a convenient location.

#### Acceptance Criteria

1. THE Extension SHALL provide a Settings_Page accessible via a button in the Popup or via the icon's context menu
2. WHEN the user opens the Settings_Page, THE Settings_Page SHALL display the current Download_Folder path
3. WHEN the user clicks the folder selection button on the Settings_Page, THE Extension SHALL open the system folder picker dialog
4. WHEN the user confirms the folder selection, THE Extension SHALL save the selected path to chrome.storage.sync
5. IF the user has not configured a Download_Folder, THEN THE Extension SHALL use the browser's default downloads folder as the Download_Folder
6. THE Extension SHALL save the last selected Capture_Mode and Save_Mode to chrome.storage.sync and restore them on the next Popup open

---

### Requirement 6: Error Handling and Browser Restrictions

**User Story:** As a user, I want to receive clear error messages so I understand why a screenshot could not be taken.

#### Acceptance Criteria

1. IF the active tab is a Chrome system page (chrome://, chrome-extension://), THEN THE Extension SHALL display a message that screenshots are not possible on this page
2. IF permission to access the tab has not been granted, THEN THE Extension SHALL display a request to grant the necessary permissions
3. WHEN a screenshot capture is in progress, THE Popup SHALL display a loading indicator until the operation completes
4. IF the capture operation takes longer than 30 seconds, THEN THE Background_Service_Worker SHALL cancel the operation and notify the user of a timeout
