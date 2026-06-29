#!/usr/bin/env python3
"""
Script to remove the localization popup from PoisJourneyUI.ts
This replaces the _runLocalizationAndWait() function with a simple version
that skips the popup entirely.
"""

import re

# Read the file
with open('src/components/PoisJourneyUI.ts', 'r', encoding='utf-8') as f:
    content = f.read()

# Pattern to match the entire _runLocalizationAndWait function
# From line 134 (function declaration) to line 199 (closing brace and return)
pattern = r'private _runLocalizationAndWait\(\): Promise<boolean> \{[\s\S]*?^\s{4}\}'

# Replacement - simple version that just returns true
replacement = '''private _runLocalizationAndWait(): Promise<boolean> {
        // ✅ Skip the localization popup entirely
        // Just return true immediately so POIs Journey can proceed
        return Promise.resolve(true);
    }'''

# Replace the function
new_content = re.sub(pattern, replacement, content, flags=re.MULTILINE)

# Write back
with open('src/components/PoisJourneyUI.ts', 'w', encoding='utf-8') as f:
    f.write(new_content)

print("✅ Successfully removed localization popup!")
print("The _runLocalizationAndWait() function has been simplified.")
print("Users can now access AR navigation immediately without any popup!")
