// LibraryUI.js - Component for the library screen with search, management and gamepad support
import React, { useState, useEffect, useRef } from 'react';
import { 
  View, Text, TouchableOpacity, Modal, TextInput,
  ScrollView, SafeAreaView, Alert, Linking,
  FlatList, ActivityIndicator, Platform, StyleSheet
} from 'react-native';
import { styles } from './styles';
import { getUserLibrary, removeBookFromLibrary, addBookToLibrary } from './userLibrary';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiSearchGutenberg, apiTranslateSentenceFast } from './apiServices';
import { fetchUrl } from './fetchUtils';
import { findBestAnchor } from './anchorUtils';
import { getGutenbergFileUrl } from './gutenbergUrls';
import Constants from 'expo-constants';
import gamepadManager from './gamepadSupport';
import GamepadIndicator from './gamepadIndicator';

// Storage key for translated titles
const TRANSLATED_TITLES_KEY = 'aoede_translated_titles';

export function LibraryUI({
  visible,
  onClose,
  uiText
}) {
  // State for user's book library
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0); // Used to force refresh
  const [libraryChanged, setLibraryChanged] = useState(false); // Track if library changed
  
  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [debugMessages, setDebugMessages] = useState([]);
  const abortControllerRef = useRef(null);
  
  // Current mode: 'library' or 'search'
  const [activeMode, setActiveMode] = useState('library');

  // Initialize gamepad support when library becomes visible
  useEffect(() => {
    if (visible && Platform.OS === 'web') {
      // Initialize gamepad support
      gamepadManager.init();
      
      // Register callbacks - we'll use primary button for activating elements
      gamepadManager.registerCallbacks({
        onPrimary: () => {
          // The primary button is handled by the gamepadManager's clickCurrentFocusedElement
        }
      });
    }
  }, [visible]);
  
  // Enhanced Exit button with 3D metallic burgundy style
  const enhancedExitButtonStyle = Platform.OS === 'web'
    ? {
        ...styles.exitButton,
        backgroundImage: 'linear-gradient(180deg, #a00030 0%, #800020 50%, #600010 100%)',
        boxShadow: '0px 3px 6px rgba(0, 0, 0, 0.3), inset 0px 1px 3px rgba(255, 255, 255, 0.4)',
        border: '1px solid #600010',
      }
    : {
        ...styles.exitButton,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.3,
        shadowRadius: 6,
        elevation: 4,
        borderWidth: 1,
        borderColor: '#600010',
      };
  
  // Enhanced Search button with 3D metallic blue style
  const enhancedSearchButtonStyle = Platform.OS === 'web'
    ? {
        ...styles.searchButton,
        backgroundImage: 'linear-gradient(180deg, #4a8ab5 0%, #3a7ca5 50%, #2a6c95 100%)',
        boxShadow: '0px 3px 6px rgba(0, 0, 0, 0.3), inset 0px 1px 3px rgba(255, 255, 255, 0.4)',
        border: '1px solid #2a6c95',
      }
    : {
        ...styles.searchButton,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.3,
        shadowRadius: 6,
        elevation: 4,
        borderWidth: 1,
        borderColor: '#2a6c95',
      };
  
  // Enhanced red Stop button style (when searching)
  const enhancedStopButtonStyle = Platform.OS === 'web'
    ? {
        ...styles.searchButton,
        backgroundImage: 'linear-gradient(180deg, #ff5555 0%, #d9534f 50%, #c9302c 100%)',
        boxShadow: '0px 3px 6px rgba(0, 0, 0, 0.3), inset 0px 1px 3px rgba(255, 255, 255, 0.4)',
        border: '1px solid #c9302c',
      }
    : {
        ...styles.searchButton,
        backgroundColor: '#d9534f',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.3,
        shadowRadius: 6,
        elevation: 4,
        borderWidth: 1,
        borderColor: '#c9302c',
      };
  
  // Enhanced button text style with subtle text shadow
  const enhancedButtonTextStyle = {
    ...styles.buttonText,
    textShadowColor: 'rgba(0, 0, 0, 0.3)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2
  };
  
  // Utility function to add debug messages
  const addDebugMessage = (message) => {
    setDebugMessages(prev => [...prev, message]);
  };
  
  // Utility function to clear debug messages
  const clearDebugMessages = () => {
    setDebugMessages([]);
  };
  
  // Load saved translated titles
  const loadTranslatedTitles = async () => {
    try {
      const savedTranslations = await AsyncStorage.getItem(TRANSLATED_TITLES_KEY);
      if (savedTranslations) {
        const translationsObject = JSON.parse(savedTranslations);
        
        // Update uiText with saved translations
        Object.keys(translationsObject).forEach(key => {
          uiText[key] = translationsObject[key];
        });
      }
    } catch (error) {
      console.error("Error loading translated titles:", error);
    }
  };

  // Save a translated title
  const saveTranslatedTitle = async (bookId, translatedTitle) => {
    try {
      // Get existing translations
      let translations = {};
      const savedTranslations = await AsyncStorage.getItem(TRANSLATED_TITLES_KEY);
      
      if (savedTranslations) {
        translations = JSON.parse(savedTranslations);
      }
      
      // Add the new translation
      translations[bookId] = translatedTitle;
      
      // Save back to AsyncStorage
      await AsyncStorage.setItem(TRANSLATED_TITLES_KEY, JSON.stringify(translations));
      
      // Also update uiText
      uiText[bookId] = translatedTitle;
      
      return true;
    } catch (error) {
      console.error("Failed to save translation:", error);
      return false;
    }
  };

  // Load user's library when modal becomes visible
  useEffect(() => {
    if (visible) {
      const initialize = async () => {
        // Load translations first
        await loadTranslatedTitles();
        // Then load library
        await loadLibrary();
      };
      
      initialize();
    }
  }, [visible, refreshKey]);
  
  // Notify parent when modal is closing if library changed
  useEffect(() => {
    return () => {
      if (libraryChanged && onClose) {
        if (onClose) {
          onClose(libraryChanged);
        }
      }
    };
  }, [libraryChanged, onClose]);
  
  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  // Function to get a sort-friendly version of a title
  const getSortableTitle = (title) => {
    // Convert to lowercase for case-insensitive comparison
    let sortableTitle = title.toLowerCase();
    
    // Remove "The ", "A ", and "An " from the beginning of the title
    sortableTitle = sortableTitle.replace(/^(the |a |an )/i, '');
    
    return sortableTitle.trim();
  };

  // Load the user's library
  const loadLibrary = async () => {
    setLoading(true);
    try {
      const userLibrary = await getUserLibrary();
      
      // Sort books by their translated title, ignoring initial articles
      const sortedBooks = [...userLibrary].sort((a, b) => {
        const titleA = getSortableTitle(getBookTitle(a));
        const titleB = getSortableTitle(getBookTitle(b));
        return titleA.localeCompare(titleB);
      });
      
      setBooks(sortedBooks);
    } catch (error) {
      console.error("Error loading library:", error);
    } finally {
      setLoading(false);
    }
  };

  // Get translated book title if available
  const getBookTitle = (book) => {
    // Try to get translated title from uiText
    const translatedTitle = uiText[book.id] || uiText[`${book.id}Title`] || uiText[book.id + 'Title'];
    return translatedTitle || book.title;
  };

  // Handle book deletion with proper confirmation
  const handleDeleteBook = (book) => {
    const confirmMessage = `${uiText.confirmDelete || "Are you sure you want to delete"} "${getBookTitle(book)}" ${uiText.fromLibrary || "from your library"}?`;
    
    // Use platform-specific confirmation
    if (Platform.OS === 'web') {
      if (confirm(confirmMessage)) {
        deleteBookFromLibrary(book.id);
      }
    } else {
      Alert.alert(
        uiText.deleteBook || "Delete Book",
        confirmMessage,
        [
          {
            text: uiText.cancel || "Cancel",
            style: "cancel"
          },
          {
            text: uiText.yes || "Yes",
            onPress: () => deleteBookFromLibrary(book.id)
          }
        ]
      );
    }
  };
  
  // Function to actually delete the book
  const deleteBookFromLibrary = async (bookId) => {
    try {
      // Show loading while deleting
      setLoading(true);
      
      const result = await removeBookFromLibrary(bookId);
      
      if (result) {
        // Mark library as changed
        setLibraryChanged(true);
        
        // Success - reload the library
        await loadLibrary();
      } else {
        // Failed to delete
        const errorMessage = uiText.errorDeletingBook || "Error deleting book";
        if (Platform.OS === 'web') {
          alert(errorMessage);
        } else {
          Alert.alert(uiText.error || "Error", errorMessage);
        }
      }
    } catch (error) {
      console.error("Error in deleteBookFromLibrary:", error);
      const errorMessage = `${uiText.errorDeletingBook || "Error deleting book"}: ${error.message}`;
      
      if (Platform.OS === 'web') {
        alert(errorMessage);
      } else {
        Alert.alert(uiText.error || "Error", errorMessage);
      }
    } finally {
      setLoading(false);
    }
  };
  
  // Function to translate title to user's language if needed
  const translateBookTitle = async (title, originalLanguage = "en") => {
    try {
      // Get the user's device language
      const userLang = typeof navigator !== 'undefined' && navigator.language
        ? navigator.language.split('-')[0]
        : 'en';
      
      // Don't translate if already in user's language
      if (userLang === originalLanguage) {
        return title;
      }
      
      // Use the apiTranslateSentenceFast function for translation
      return await apiTranslateSentenceFast(title, originalLanguage, userLang);
    } catch (error) {
      console.error("Error translating title:", error);
      return title; // Return original title on error
    }
  };
  
  // Function to add a book from search results to library
  const handleAddBook = async (book) => {
    try {
      setLoading(true);
      
      const { title: formattedTitle, author } = book;
      
      // Generate a consistent ID
      const bookId = book.bookId || `custom_${Date.now()}`;
      
      // Format the book for storage
      const newBook = {
        id: bookId,
        title: formattedTitle,  // Store the formatted title with author
        author: author,
        url: book.url,
        language: book.language || "en",
        format: "text"
      };
      
      // Translate the title
      const translatedTitle = await translateBookTitle(formattedTitle, book.language || "en");
      
      const success = await addBookToLibrary(newBook);
      
      if (success) {
        // Save the translation to persistent storage if different from original
        if (translatedTitle && translatedTitle !== formattedTitle) {
          await saveTranslatedTitle(bookId, translatedTitle);
        }
        
        // Mark library as changed
        setLibraryChanged(true);
        
        // Remove the added book from search results
        setSearchResults(prevResults => 
          prevResults.filter(item => item.url !== book.url)
        );
        
        // Update library
        await loadLibrary();
        
        // Show success message with translated title if available
        const displayTitle = translatedTitle || formattedTitle;
        const message = `${uiText.bookAdded || "Book added to library"}: ${displayTitle}`;
        if (Platform.OS === 'web') {
          alert(message);
        } else {
          Alert.alert(uiText.success || "Success", message);
        }
      } else {
        throw new Error("Failed to add book");
      }
    } catch (error) {
      const errorMessage = `${uiText.errorAddingBook || "Error adding book"}: ${error.message}`;
      if (Platform.OS === 'web') {
        alert(errorMessage);
      } else {
        Alert.alert(uiText.error || "Error", errorMessage);
      }
    } finally {
      setLoading(false);
    }
  };
  
  // ---- Search Functionality ----
  
  const processBook = async ({ bookId, title, author, language }, signal) => {
    const existingUrl = books.find((book) => book.id === bookId)?.url;
    let url = existingUrl || `https://www.gutenberg.org/files/${bookId}/${bookId}-h/${bookId}-h.htm`;

    try {
      let html;
      try {
        html = await fetchUrl(url, signal);
      } catch (error) {
        if (existingUrl || error.status !== 404) throw error;
        url = `https://www.gutenberg.org/cache/epub/${bookId}/pg${bookId}-images.html`;
        html = await fetchUrl(url, signal);
      }

      if (!existingUrl) {
        const anchor = findBestAnchor(html);
        if (!anchor) {
          addDebugMessage(`No suitable anchor found for ${title}`);
          return null;
        }
        url += `#${anchor}`;
      }

      return { title: `${title} by ${author}`, author, bookId, url, language };
    } catch (error) {
      if (signal.aborted) return null;
      if (error.status !== 404) throw error;
      addDebugMessage(`Could not open ${title}: ${error.message}`);
      return null;
    }
  };

  // Stop search
  const stopSearch = () => {
    if (isSearching && abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsSearching(false);
      addDebugMessage('Search stopped by user');
    }
  };
  
  // Start search
  const handleSearch = async () => {
    if (isSearching) {
      stopSearch();
      return;
    }
    
    if (!searchQuery.trim()) {
      const message = uiText.enterSearchQuery || "Please enter a search query";
      if (Platform.OS === 'web') {
        alert(message);
      } else {
        Alert.alert(uiText.error || "Error", message);
      }
      return;
    }
    
    // Clear previous results and debug messages
    setSearchResults([]);
    clearDebugMessages();
    setIsSearching(true);
    
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      addDebugMessage('Starting search...');
      const matches = await apiSearchGutenberg(searchQuery, controller.signal);
      if (controller.signal.aborted) return;
      let processedCount = 0;
      for (const match of matches) {
        if (controller.signal.aborted) return;

        const bookInfo = await processBook(match, controller.signal);
        if (controller.signal.aborted) return;

        if (bookInfo) {
          setSearchResults((previous) => [...previous, bookInfo]);
          processedCount++;
        }
      }
      addDebugMessage(`Search completed: ${processedCount} books processed successfully`);
    } catch (err) {
      if (!controller.signal.aborted) {
        addDebugMessage(`Error: ${err.message}`);
        const errorMessage = `${uiText.searchError || "Search error"}: ${err.message}`;
        if (Platform.OS === 'web') {
          alert(errorMessage);
        } else {
          Alert.alert(uiText.error || "Error", errorMessage);
        }
      }
    } finally {
      if (abortControllerRef.current === controller) setIsSearching(false);
    }
  };

  // Handle closing the library modal with improved approach
  const handleClose = () => {
    // Store current value before resetting
    const wasChanged = libraryChanged;
    
    // Reset the flag immediately to prevent future triggers
    setLibraryChanged(false);
    
    // Call onClose with the stored value
    if (onClose) {
      onClose(wasChanged);
    }
  };
  
  // Handle opening URL
  const handleOpenURL = async (url) => {
    try {
      const mirrorUrl = getGutenbergFileUrl(new URL(url));
      await Linking.openURL(mirrorUrl || url);
    } catch (err) {
      console.error('Error opening URL:', err);
      const message = uiText.cannotOpenURL || "Cannot open URL";
      if (Platform.OS === 'web') {
        alert(message);
      } else {
        Alert.alert(uiText.error || "Error", message);
      }
    }
  };

  // Render a library book item
  const renderLibraryBookItem = ({ item, index }) => (
    <View style={styles.bookListItem}>
      <View style={styles.bookInfoContainer}>
        <TouchableOpacity onPress={() => handleOpenURL(item.url)}>
          <Text style={styles.bookTitleLink}>{getBookTitle(item)}</Text>
        </TouchableOpacity>
        <Text style={styles.bookLanguage}>{item.language}</Text>
      </View>
      <TouchableOpacity
        id={`delete-button-${index}`}
        style={styles.deleteButton}
        onPress={() => handleDeleteBook(item)}
      >
        <Text style={styles.deleteButtonText}>{uiText.deleteBook || "Delete"}</Text>
      </TouchableOpacity>
    </View>
  );
  
  // Render a search result item
  const renderSearchResultItem = ({ item, index }) => (
    <View style={styles.bookListItem}>
      <View style={styles.bookInfoContainer}>
        <TouchableOpacity onPress={() => handleOpenURL(item.url)}>
          <Text style={styles.bookTitleLink}>{item.title}</Text>
        </TouchableOpacity>
        <Text style={styles.bookLanguage}>{item.language}</Text>
      </View>
      <TouchableOpacity
        id={`add-button-${index}`}
        style={styles.addButton}
        onPress={() => handleAddBook(item)}
      >
        <Text style={styles.addButtonText}>{uiText.addBook || "Add"}</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={handleClose}
    >
      <SafeAreaView style={styles.libraryModal}>
        <View style={styles.libraryContentWrapper}>
          {/* Header with Exit button */}
          <View style={styles.libraryHeader}>
            <Text style={styles.libraryTitle}>
              {uiText.library || "Library"}
            </Text>
            <TouchableOpacity 
              id="library-close-button"
              style={enhancedExitButtonStyle} 
              onPress={handleClose}
            >
              <Text style={enhancedButtonTextStyle}>
                {uiText.exit || "Exit"}
              </Text>
            </TouchableOpacity>
          </View>
          
          {/* Tab buttons for Library/Search */}
          <View style={styles.tabsContainer}>
            <TouchableOpacity
              id="tab-library"
              style={[
                styles.tabButton,
                activeMode === 'library' ? styles.activeTabButton : null
              ]}
              onPress={() => setActiveMode('library')}
            >
              <Text style={[
                styles.tabButtonText,
                activeMode === 'library' ? styles.activeTabButtonText : null
              ]}>
                {uiText.myLibrary || "My Library"}
              </Text>
            </TouchableOpacity>
            
            <TouchableOpacity
              id="tab-search"
              style={[
                styles.tabButton,
                activeMode === 'search' ? styles.activeTabButton : null
              ]}
              onPress={() => setActiveMode('search')}
            >
              <Text style={[
                styles.tabButtonText,
                activeMode === 'search' ? styles.activeTabButtonText : null
              ]}>
                {uiText.searchBooks || "Search Books"}
              </Text>
            </TouchableOpacity>
          </View>
          
          {/* Search Section */}
          {activeMode === 'search' && (
            <View style={styles.searchContainer}>
              <View style={styles.searchInputContainer}>
                <TextInput
                  id="search-input"
                  style={styles.searchInput}
                  placeholder={uiText.searchPlaceholder || "Search Project Gutenberg by title, author, or subject"}
                  placeholderTextColor="#bbbbbb"
                  fontStyle="italic"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  onSubmitEditing={handleSearch}
                  editable={!isSearching}
                />
                <TouchableOpacity
                  id="search-button"
                  style={isSearching ? enhancedStopButtonStyle : enhancedSearchButtonStyle}
                  onPress={handleSearch}
                >
                  <Text style={enhancedButtonTextStyle}>
                    {isSearching 
                      ? (uiText.stopSearch || "Stop") 
                      : (uiText.search || "Search")}
                  </Text>
                </TouchableOpacity>
              </View>
              
              {/* Search Results */}
              <View style={styles.resultsContainer}>
                {isSearching && searchResults.length === 0 ? (
                  <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color="#800020" />
                    <Text style={styles.loadingText}>
                      {uiText.searching || "Searching..."}
                    </Text>
                  </View>
                ) : (
                  <FlatList
                    data={searchResults}
                    renderItem={renderSearchResultItem}
                    keyExtractor={(item, index) => `search_${index}`}
                    contentContainerStyle={styles.bookList}
                    ListEmptyComponent={
                      !isSearching && searchQuery.trim() ? (
                        <View style={styles.emptyResultsContainer}>
                          <Text style={styles.emptyResultsText}>
                            No books found matching "{searchQuery}"
                          </Text>
                        </View>
                      ) : null
                    }
                  />
                )}
              </View>
            </View>
          )}
          
          {/* Library Section */}
          {activeMode === 'library' && (
            <View style={styles.libraryContent}>
              {loading ? (
                <View style={styles.loadingContainer}>
                  <ActivityIndicator size="large" color="#800020" />
                  <Text style={styles.loadingText}>
                    {uiText.loading || "Loading..."}
                  </Text>
                </View>
              ) : books.length === 0 ? (
                <View style={styles.emptyLibraryContainer}>
                  <Text style={styles.emptyLibraryText}>
                    {uiText.emptyLibrary || "Your library is empty."}
                  </Text>
                </View>
              ) : (
                <FlatList
                  data={books}
                  renderItem={renderLibraryBookItem}
                  keyExtractor={item => item.id}
                  contentContainerStyle={styles.bookList}
                />
              )}
            </View>
          )}

          {/* Smart gamepad indicator - only shows when gamepad is connected */}
          <GamepadIndicator />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export default LibraryUI;
